export const partCategories = [
  { id: 'steering-suspension', ar: 'العفشة والدركسيون', en: 'Suspension & steering', parts: [
    { id: 'steering-rack', ar: 'اسكترا / علبة دركسيون', en: 'Steering rack', terms: ['اسكترا', 'علبة دركسيون', 'steering rack', 'power steering rack'] },
    { id: 'shocks', ar: 'مساعدين', en: 'Shock absorbers', terms: ['مساعد', 'مساعدين', 'shock absorber', 'shock', 'strut'] },
    { id: 'control-arm', ar: 'مقصات', en: 'Control arms', terms: ['مقص', 'مقصات', 'control arm', 'wishbone'] },
    { id: 'tie-rod', ar: 'بارات / أطراف دركسيون', en: 'Tie rods', terms: ['بار دركسيون', 'بارات', 'طرف دركسيون', 'tie rod'] },
    { id: 'springs', ar: 'سوست عفشة', en: 'Suspension springs', terms: ['سوست', 'سوستة', 'coil spring', 'suspension spring'] }
  ] },
  { id: 'engine', ar: 'الموتور والتبريد', en: 'Engine & cooling', parts: [
    { id: 'engine-assembly', ar: 'موتور / محرك', en: 'Engine', terms: ['موتور', 'ماتور', 'محرك', 'engine'] },
    { id: 'radiator', ar: 'ردياتير', en: 'Radiator', terms: ['ردياتير', 'رديتر', 'radiator'] },
    { id: 'water-pump', ar: 'طرمبة مياه', en: 'Water pump', terms: ['طرمبة مياه', 'طلمبة مياه', 'مضخة مياه', 'water pump'] },
    { id: 'timing-belt', ar: 'سير كاتينة', en: 'Timing belt', terms: ['سير كاتينة', 'timing belt', 'timing chain'] },
    { id: 'spark-plugs', ar: 'بوجيهات', en: 'Spark plugs', terms: ['بوجيه', 'بوجيهات', 'spark plug'] }
  ] },
  { id: 'transmission', ar: 'الفتيس ونقل الحركة', en: 'Transmission & drivetrain', parts: [
    { id: 'gearbox', ar: 'فتيس / ناقل حركة', en: 'Gearbox', terms: ['فتيس', 'ناقل حركة', 'gearbox', 'transmission'] },
    { id: 'cv-axle', ar: 'كبالن / عكس', en: 'CV axle & joints', terms: ['كوبلن', 'كبالن', 'عكس', 'cv joint', 'cv axle', 'drive shaft'] },
    { id: 'clutch', ar: 'دبرياج', en: 'Clutch', terms: ['دبرياج', 'ديسك واسطوانة', 'clutch'] }
  ] },
  { id: 'brakes', ar: 'الفرامل', en: 'Brakes', parts: [
    { id: 'brake-discs', ar: 'طنابير', en: 'Brake discs', terms: ['طنبورة', 'طنابير', 'brake disc', 'brake rotor'] },
    { id: 'brake-pads', ar: 'تيل فرامل', en: 'Brake pads', terms: ['تيل فرامل', 'تيل', 'brake pad'] },
    { id: 'calipers', ar: 'كاليبر فرامل', en: 'Brake calipers', terms: ['كاليبر', 'brake caliper'] }
  ] },
  { id: 'ac', ar: 'التكييف', en: 'Air conditioning', parts: [
    { id: 'ac-compressor', ar: 'كباس تكييف', en: 'AC compressor', terms: ['كباس', 'كمبروسر', 'compressor'] },
    { id: 'ac-condenser', ar: 'سربنتينة تكييف', en: 'AC condenser', terms: ['سربنتينة', 'مكثف تكييف', 'ac condenser', 'a/c condenser'] }
  ] },
  { id: 'electrical', ar: 'الكهرباء والإنارة', en: 'Electrical & lighting', parts: [
    { id: 'headlights', ar: 'فوانيس', en: 'Vehicle lamps', terms: ['فانوس', 'فوانيس', 'headlight', 'headlamp', 'tail light', 'taillight'] },
    { id: 'alternator', ar: 'دينامو', en: 'Alternator', terms: ['دينامو', 'alternator'] },
    { id: 'starter', ar: 'مارش', en: 'Starter motor', terms: ['مارش', 'starter'] },
    { id: 'battery', ar: 'بطارية', en: 'Battery', terms: ['بطارية', 'بطاريه', 'battery'] }
  ] },
  { id: 'body', ar: 'الصاج والهيكل', en: 'Body panels', parts: [
    { id: 'bumper', ar: 'اكصدام', en: 'Bumper', terms: ['اكصدام', 'اكسدام', 'صدّام', 'صدام', 'bumper'] },
    { id: 'fender', ar: 'رفرف', en: 'Fender', terms: ['رفرف', 'fender', 'wing panel'] },
    { id: 'door', ar: 'باب', en: 'Door', terms: ['باب', 'door'] }
  ] },
  { id: 'fuel-filters', ar: 'الوقود والفلاتر', en: 'Fuel & filters', parts: [
    { id: 'fuel-pump', ar: 'طرمبة بنزين', en: 'Fuel pump', terms: ['طرمبة بنزين', 'طلمبة بنزين', 'مضخة وقود', 'fuel pump'] },
    { id: 'oil-filter', ar: 'فلتر زيت', en: 'Oil filter', terms: ['فلتر زيت', 'oil filter'] },
    { id: 'air-filter', ar: 'فلتر هواء', en: 'Air filter', terms: ['فلتر هواء', 'فلتر هوا', 'air filter'] }
  ] }
];

import { matchesYear, parseYearField } from './csv-import.js';
import {
  PRODUCT_CATEGORIES,
  getCategories,
  getSubcategories,
  isValidCategory,
  isValidSubcategory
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

export const LEGACY_CATEGORY_MAP = {
  'steering-suspension': 'عفشة',
  'engine': 'محرك',
  'transmission': 'ناقل الحركة (جير)',
  'brakes': 'فرامل',
  'ac': 'تكييف',
  'electrical': 'كهرباء',
  'body': 'بودي خارجي',
  'fuel-filters': 'نظام الوقود'
};

export const LEGACY_PART_MAP = {
  'steering-rack': 'دركسيون (جريدة)',
  'shocks': 'مساعدين أمامي',
  'control-arm': 'مقصات',
  'tie-rod': 'مفصلات (روتيلات)',
  'springs': 'سوست',
  'engine-assembly': 'موتور كامل',
  'radiator': 'رادياتير',
  'water-pump': 'طلمبة مياه',
  'timing-belt': 'طقم كاتينة',
  'spark-plugs': 'بوجيهات وكويلات',
  'gearbox': 'جير أوتوماتيك',
  'cv-axle': 'كوبلن',
  'clutch': 'طقم دبرياج',
  'brake-discs': 'دسكات فرامل',
  'brake-pads': 'تيل فرامل أمامي',
  'calipers': 'كاليبر',
  'ac-compressor': 'كمبروسر تكييف',
  'ac-condenser': 'كوندنسر (رديتير تكييف)',
  'headlights': 'فانوس أمامي',
  'alternator': 'دينامو',
  'starter': 'مارش',
  'battery': 'بطارية',
  'bumper': 'إكصدام أمامي',
  'fender': 'رفرف أمامي',
  'door': 'قفل باب',
  'fuel-pump': 'طرمبة بنزين',
  'oil-filter': 'فلتر زيت',
  'air-filter': 'فلتر هوا'
};

const SUBCATEGORY_TERMS = {
  'دركسيون (جريدة)': ['اسكترا', 'إسكترا', 'علبة دركسيون', 'دركسيون', 'جريدة دركسيون', 'جريدة', 'steering rack', 'power steering rack'],
  'مساعدين أمامي': ['مساعدين أمامي', 'مساعدين امامي', 'مساعد أمامي', 'مساعد امامي', 'مساعدين أمامية', 'مساعدين امامية', 'مساعدين', 'مساعد', 'shock absorber', 'shock', 'strut'],
  'مساعدين خلفي': ['مساعدين خلفي', 'مساعدين خلفية', 'مساعد خلفي', 'مساعدين', 'مساعد'],
  'مقصات': ['مقص', 'مقصات', 'control arm', 'wishbone'],
  'مفصلات (روتيلات)': ['مفصلات', 'روتيلات', 'روتيل', 'بار دركسيون', 'بارات', 'طرف دركسيون', 'tie rod'],
  'سوست': ['سوست', 'سوستة', 'coil spring', 'suspension spring'],
  'كوبلن': ['كوبلن', 'كبالن', 'عكس', 'cv joint', 'cv axle', 'drive shaft'],
  'طرمبة دركسيون': ['طرمبة دركسيون', 'طلمبة دركسيون', 'مضخة دركسيون', 'طلمبة باور', 'طرمبة باور', 'power steering pump'],
  'موتور كامل': ['موتور كامل', 'موتور', 'ماتور', 'محرك', 'engine'],
  'رأس سلندر (وش سلندر)': ['رأس سلندر', 'راس سلندر', 'وش سلندر', 'سلندر', 'cylinder head'],
  'طقم كاتينة': ['طقم كاتينة', 'سير كاتينة', 'جنزير كاتينة', 'كاتينة', 'timing belt', 'timing chain'],
  'بوجيهات وكويلات': ['بوجيه', 'بوجيهات', 'كويل', 'كويلات', 'spark plug'],
  'طرمبة زيت': ['طرمبة زيت', 'طلمبة زيت', 'مضخة زيت', 'oil pump'],
  'طرمبة بنزين': ['طرمبة بنزين', 'طلمبة بنزين', 'مضخة وقود', 'مضخة بنزين', 'fuel pump'],
  'تيربو': ['تيربو', 'turbo'],
  'جير أوتوماتيك': ['جير أوتوماتيك', 'جير اوتوماتيك', 'فتيس أوتوماتيك', 'فتيس اوتوماتيك', 'فتيس اتوماتيك', 'فتيس', 'ناقل حركة', 'gearbox', 'transmission'],
  'جير مانيوال': ['جير مانيوال', 'فتيس مانيوال', 'فتيس عادي'],
  'طقم دبرياج': ['طقم دبرياج', 'دبرياج', 'ديسك واسطوانة', 'اسطوانة دبرياج', 'clutch'],
  'تيل فرامل أمامي': ['تيل فرامل أمامي', 'تيل فرامل امامي', 'تيل فرامل', 'تيل', 'brake pad'],
  'تيل فرامل خلفي': ['تيل فرامل خلفي', 'تيل فرامل', 'تيل'],
  'دسكات فرامل': ['دسكات فرامل', 'ديسكات فرامل', 'طنابير', 'طنبورة', 'brake disc', 'brake rotor'],
  'طنابير': ['طنابير', 'طنبورة', 'brake disc', 'brake drum'],
  'كاليبر': ['كاليبر', 'brake caliper'],
  'كمبروسر تكييف': ['كمبروسر تكييف', 'كمبروسر', 'كباس تكييف', 'كباس', 'compressor'],
  'كوندنسر (رديتير تكييف)': ['كوندنسر', 'رديتير تكييف', 'سربنتينة تكييف', 'سربنتينة', 'ac condenser', 'a/c condenser'],
  'فانوس أمامي': ['فانوس أمامي', 'فانوس امامي', 'فانوس', 'فوانيس', 'كشاف أمامي', 'كشاف', 'headlight', 'headlamp'],
  'فانوس خلفي': ['فانوس خلفي', 'فوانيس خلفية', 'اسطب', 'استوب', 'tail light', 'taillight'],
  'دينامو': ['دينامو', 'alternator'],
  'مارش': ['مارش', 'starter', 'starter motor'],
  'بطارية': ['بطارية', 'بطاريه', 'battery'],
  'إكصدام أمامي': ['إكصدام أمامي', 'اكصدام أمامي', 'اكصدام امامي', 'اكصدام', 'اكسدام', 'صدّام', 'صدام', 'bumper'],
  'إكصدام خلفي': ['إكصدام خلفي', 'اكصدام خلفي', 'اكصدام', 'اكسدام', 'صدام', 'bumper'],
  'رفرف أمامي': ['رفرف أمامي', 'رفرف امامي', 'رفرف', 'fender', 'wing panel'],
  'رفرف خلفي': ['رفرف خلفي', 'رفرف'],
  'قفل باب': ['باب', 'قفل باب', 'door'],
  'فلتر زيت': ['فلتر زيت', 'oil filter'],
  'فلتر هوا': ['فلتر هوا', 'فلتر هواء', 'air filter'],
  'فلتر بنزين': ['فلتر بنزين', 'fuel filter'],
  'رادياتير': ['رادياتير', 'ردياتير', 'رديتر', 'radiator'],
  'طلمبة مياه': ['طلمبة مياه', 'طرمبة مياه', 'مضخة مياه', 'water pump']
};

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
// Enrich bilingual token synonyms from the full Egypt vehicle catalog
for (const make of getAllMakes()) {
  registerSynonymGroup([make.slug, make.slug.replace(/_/g, ' '), make.en, make.ar]);
}
for (const { model } of getAllModelsWithMake()) {
  const shortEn = String(model.en || '').replace(/\([^)]*\)/g, '').trim();
  const shortAr = String(model.ar || '').replace(/\([^)]*\)/g, '').trim();
  registerSynonymGroup([model.slug, model.slug.replace(/_/g, ' '), shortEn, shortAr]);
}

function getTokenVariants(token) {
  const variants = [token];
  const synonyms = tokenSynonymMap.get(token);
  if (synonyms) {
    for (const syn of synonyms) variants.push(syn);
  }
  return variants;
}

const GENERIC_PART_MODIFIERS = new Set([
  'امامي', 'اماميه', 'خلفي', 'خلفيه', 'جانبي', 'جانبيه', 'يمين', 'شمال', 'يسار',
  'كامل', 'كامله', 'طقم', 'صغير', 'كبير', 'داخلي', 'خارجي', 'ثالث', 'قدام', 'غطاء'
]);

export function getSubcategoryTerms(sub) {
  if (SUBCATEGORY_TERMS[sub]) return SUBCATEGORY_TERMS[sub];
  if (subcategoryTermsCache.has(sub)) return subcategoryTermsCache.get(sub);
  const cleaned = String(sub || '').replace(/[()\/,-]/g, ' ').trim();
  const words = cleaned.split(/\s+/).filter(w => w.length > 2 && !GENERIC_PART_MODIFIERS.has(normalizeSearchValue(w)));
  const terms = [sub, ...words];
  setBoundedMap(subcategoryTermsCache, sub, terms);
  return terms;
}

function getNormalizedListing(item) {
  if (!item || typeof item !== 'object') {
    return {
      make: '',
      model: '',
      year: '',
      partName: '',
      partNumber: '',
      oemCode: '',
      category: '',
      subcategory: '',
      fitmentEvidence: '',
      combinedText: '',
      searchFields: []
    };
  }
  const cached = normalizedListingCache.get(item);
  if (
    cached &&
    cached.rawMake === item.make &&
    cached.rawModel === item.model &&
    cached.rawYear === item.year &&
    cached.rawPartName === item.partName &&
    cached.rawPartNumber === item.partNumber &&
    cached.rawCategory === item.category &&
    cached.rawSubcategory === item.subcategory &&
    cached.rawFitmentEvidence === item.fitmentEvidence
  ) {
    return cached;
  }

  const make = normalizeSearchValue(item.make);
  const model = normalizeSearchValue(item.model);
  const year = normalizeSearchValue(item.year);
  const partName = normalizeSearchValue(item.partName);
  const partNumber = normalizeSearchValue(item.partNumber);
  const oemCode = normalizeOemCode(item.partNumber);
  const fitmentEvidence = normalizeSearchValue(item.fitmentEvidence);
  const category = normalizeSearchValue(item.category);
  const subcategory = normalizeSearchValue(item.subcategory);
  const searchFields = [partName, partNumber, make, model, year, fitmentEvidence, category, subcategory];
  const combinedText = searchFields.filter(Boolean).join(' ');

  const entry = {
    rawMake: item.make,
    rawModel: item.model,
    rawYear: item.year,
    rawPartName: item.partName,
    rawPartNumber: item.partNumber,
    rawCategory: item.category,
    rawSubcategory: item.subcategory,
    rawFitmentEvidence: item.fitmentEvidence,
    make,
    model,
    year,
    partName,
    partNumber,
    oemCode,
    fitmentEvidence,
    category,
    subcategory,
    combinedText,
    searchFields
  };
  normalizedListingCache.set(item, entry);
  return entry;
}

function getNormalizedPartTerms(category, part, resolvedPart) {
  const cacheKey = `${category}::${part}::${resolvedPart}`;
  if (resolvedPartTermsCache.has(cacheKey)) return resolvedPartTermsCache.get(cacheKey);
  const legacyGroup = partCategories.find(c => c.id === category);
  const legacyPart = legacyGroup?.parts.find(p => p.id === part);
  const rawTerms = legacyPart?.terms ? legacyPart.terms : getSubcategoryTerms(resolvedPart);
  const normalized = [...new Set(rawTerms.map(normalizeSearchValue).filter(Boolean))];
  setBoundedMap(resolvedPartTermsCache, cacheKey, normalized);
  return normalized;
}

function getNormalizedCategoryTerms(category, resolvedCategory) {
  const cacheKey = `${category}::${resolvedCategory}`;
  if (resolvedCategoryTermsCache.has(cacheKey)) return resolvedCategoryTermsCache.get(cacheKey);
  const legacyGroup = partCategories.find(c => c.id === category);
  let rawTerms;
  if (legacyGroup) {
    rawTerms = legacyGroup.parts.flatMap(p => p.terms);
  } else {
    const subs = getSubcategories(resolvedCategory);
    rawTerms = [resolvedCategory, ...subs.flatMap(s => getSubcategoryTerms(s))];
  }
  const normalized = [...new Set(rawTerms.map(normalizeSearchValue).filter(Boolean))];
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

  // 3. Multi-token cross-field match (supports "فانوس كورولا 2018", "toyota alternator", etc.)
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
        if (norm.partName.includes(token) || norm.subcategory.includes(token)) {
          bestForToken = 28;
        } else if (norm.make.includes(token) || norm.model.includes(token) || norm.category.includes(token)) {
          bestForToken = 24;
        } else if (norm.combinedText.includes(token)) {
          bestForToken = 16;
        } else {
          // Check bilingual/automotive synonyms
          const variants = getTokenVariants(token);
          for (let v = 1; v < variants.length; v += 1) {
            const syn = variants[v];
            if (syn.length >= 2 && norm.combinedText.includes(syn)) {
              bestForToken = 14;
              break;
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
  const { make = '', model = '', year = '', queryText = '', category = '', part = '' } = filters;

  const hasCategory = Boolean(category && normalizeSearchValue(category) !== 'all');
  const hasPart = Boolean(part && normalizeSearchValue(part) !== 'all');

  const resolvedCategory = LEGACY_CATEGORY_MAP[category] || category;
  const resolvedPart = LEGACY_PART_MAP[part] || part;

  if (hasCategory) {
    const isCatValid = isValidCategory(resolvedCategory) || partCategories.some(c => c.id === category);
    if (!isCatValid) return [];
  }

  if (hasPart) {
    if (!hasCategory) return [];
    const isSubValid = (isValidCategory(resolvedCategory) && isValidSubcategory(resolvedCategory, resolvedPart))
      || partCategories.find(c => c.id === category)?.parts.some(p => p.id === part);
    if (!isSubValid) return [];
  }

  const partTerms = hasPart ? getNormalizedPartTerms(category, part, resolvedPart) : null;
  const categoryTerms = (hasCategory && !hasPart) ? getNormalizedCategoryTerms(category, resolvedCategory) : null;

  const sanitizedQuery = sanitizeQueryInput(queryText);
  const search = normalizeSearchValue(sanitizedQuery);
  const queryOem = normalizeOemCode(sanitizedQuery);
  const tokens = tokenizeSearchQuery(sanitizedQuery);

  const normMake = normalizeSearchValue(make);
  const normModel = normalizeSearchValue(model);
  const normYear = normalizeSearchValue(year);
  const normResolvedPart = hasPart ? normalizeSearchValue(resolvedPart) : '';
  const normResolvedCategory = hasCategory ? normalizeSearchValue(resolvedCategory) : '';
  const hasMake = Boolean(normMake && normMake !== 'all');
  const hasModel = Boolean(normModel && normModel !== 'all');
  const hasYear = Boolean(normYear && normYear !== 'all');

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

    if (hasPart) {
      if (norm.subcategory) {
        if (norm.subcategory !== normResolvedPart) continue;
      } else if (norm.category && norm.category !== normResolvedCategory) {
        continue;
      } else {
        const nameMatch = partTerms && partTerms.some(term => norm.partName.includes(term));
        if (!nameMatch) continue;
      }
    } else if (hasCategory) {
      if (norm.category) {
        if (norm.category !== normResolvedCategory) continue;
      } else {
        const nameMatch = categoryTerms && categoryTerms.some(term => norm.partName.includes(term));
        if (!nameMatch) continue;
      }
    }

    if (!search) {
      matched.push({ item, score: 0, idx });
      continue;
    }

    const score = scoreListingQueryMatch(item, norm, search, queryOem, tokens);
    if (score > 0) {
      matched.push({ item, score, idx });
    }
  }

  if (search && matched.length > 1) {
    matched.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
  }

  return matched.map(entry => entry.item);
}

// Compute live category counts against current non-category filters in a single pass
export function computeCategoryCounts(listings, filters = {}) {
  const baseMatches = filterParts(listings, {
    make: filters.make || '',
    model: filters.model || '',
    year: filters.year || '',
    queryText: filters.queryText || ''
  });
  const counts = new Map();
  const categories = getCategories();

  for (let c = 0; c < categories.length; c += 1) {
    const cat = categories[c];
    const normCat = normalizeSearchValue(cat);
    const terms = getNormalizedCategoryTerms(cat, cat);
    let hitCount = 0;
    for (let i = 0; i < baseMatches.length; i += 1) {
      const norm = getNormalizedListing(baseMatches[i]);
      if (norm.category) {
        if (norm.category === normCat) hitCount += 1;
      } else if (terms.some(term => norm.partName.includes(term))) {
        hitCount += 1;
      }
    }
    if (hitCount > 0) {
      counts.set(cat, hitCount);
    }
  }

  return { total: baseMatches.length, counts };
}

// Extract structured search intent (make, model, year, category, part) from free-text queries
export function extractSearchIntent(queryText, listings = []) {
  const sanitized = sanitizeQueryInput(queryText);
  const tokens = tokenizeSearchQuery(sanitized);
  if (tokens.length === 0) return null;

  const intent = { make: '', model: '', year: '', category: '', part: '' };

  // 1. Detect 4-digit year token
  for (const token of tokens) {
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

  // 3. Detect canonical subcategory & parent category
  const categories = getCategories();
  outer:
  for (const cat of categories) {
    const subs = getSubcategories(cat);
    for (const sub of subs) {
      const terms = getSubcategoryTerms(sub).map(normalizeSearchValue);
      for (const token of tokens) {
        if (token.length < 3) continue;
        if (terms.some(term => term === token || (term.length >= 4 && term.includes(token)))) {
          intent.category = cat;
          intent.part = sub;
          break outer;
        }
      }
    }
  }

  const detectedCount = [intent.make, intent.model, intent.year, intent.category].filter(Boolean).length;
  // Offer intent banner only when at least 2 structured dimensions (e.g. model+year or part+model) are extracted
  return detectedCount >= 2 ? intent : null;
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
    const label = String(item?.subcategory || item?.partName || '').trim();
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

  // 1. Matching categories & subcategories with live counts
  const categoryHits = [];
  const allCategories = getCategories();
  for (const cat of allCategories) {
    const subs = getSubcategories(cat);
    for (const sub of subs) {
      const normSub = normalizeSearchValue(sub);
      const terms = getSubcategoryTerms(sub).map(normalizeSearchValue);
      const matchesSub = normSub.includes(normQuery)
        || terms.some(t => t.includes(normQuery))
        || (tokens.length > 0 && tokens.every(tok => normSub.includes(tok) || terms.some(t => t.includes(tok))));
      if (matchesSub) {
        const count = filterParts(safeListings, { category: cat, part: sub }).length;
        if (count > 0 || safeListings.length === 0) {
          categoryHits.push({ category: cat, part: sub, label: sub, parentLabel: cat, count });
        }
      }
    }
    const normCat = normalizeSearchValue(cat);
    if (normCat.includes(normQuery)) {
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
    const matchTokens = tokens.length > 0 && tokens.every(tok => {
      if (combined.includes(tok)) return true;
      return getTokenVariants(tok).some(syn => combined.includes(syn));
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
  const productHits = matchingListings.slice(0, maxProducts).map(item => {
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
    category: String(filters.category || '').trim(),
    part: String(filters.part || '').trim(),
    queryText: sanitizeQueryInput(filters.queryText || '')
  };

  // 1. Smart filter relaxation (drop one constraint at a time in conversion priority order)
  const relaxations = [];
  const relaxationPlan = [
    { key: 'year', patch: { year: '' }, labelAr: 'إزالة فلتر السنة', labelEn: 'Remove year filter' },
    { key: 'part', patch: { part: '' }, labelAr: 'توسيع نوع القطعة', labelEn: 'Broaden part type' },
    { key: 'category', patch: { category: '', part: '' }, labelAr: 'البحث في كل التصنيفات', labelEn: 'Search all categories' },
    { key: 'model', patch: { model: '', year: '' }, labelAr: 'كل موديلات الماركة', labelEn: 'All models for this make' },
    { key: 'queryText', patch: { queryText: '' }, labelAr: 'عرض كل القطع المطابقة للسيارة', labelEn: 'Show all parts matching vehicle' },
    { key: 'make', patch: { make: '', model: '', year: '' }, labelAr: 'البحث في كل السيارات', labelEn: 'Search across all vehicles' }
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
      part: [cleanFilters.queryText, cleanFilters.part || cleanFilters.category].filter(Boolean).join(' — ')
    }
  };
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
    normalizeSearchValue(entry?.category || ''),
    normalizeSearchValue(entry?.part || '')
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
      .filter(item => item && typeof item === 'object' && (item.query || item.make || item.category))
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
    category: sanitizeQueryInput(entry?.category || '', 60),
    part: sanitizeQueryInput(entry?.part || '', 60),
    timestamp: Date.now()
  };
  if (!normalizedEntry.query && !normalizedEntry.make && !normalizedEntry.category) {
    return loadRecentSearches(storage);
  }
  const key = recentSearchKey(normalizedEntry);
  const existing = loadRecentSearches(storage).filter(item => recentSearchKey(item) !== key);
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
  const updated = loadRecentSearches(storage).filter(item => recentSearchKey(item) !== targetKey);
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
    return {
      make: sanitizeQueryInput(parsed.make, 60),
      model: sanitizeQueryInput(parsed.model || '', 60),
      year: sanitizeQueryInput(parsed.year || '', 20)
    };
  } catch {
    return null;
  }
}

export function saveLastVehicle(vehicle, storage = getDefaultStorage()) {
  if (!storage || typeof storage.setItem !== 'function') return null;
  const make = sanitizeQueryInput(vehicle?.make || '', 60);
  if (!make) return null;
  const payload = {
    make,
    model: sanitizeQueryInput(vehicle?.model || '', 60),
    year: sanitizeQueryInput(vehicle?.year || '', 20)
  };
  try {
    storage.setItem(LAST_VEHICLE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
  return payload;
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
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim();
}

