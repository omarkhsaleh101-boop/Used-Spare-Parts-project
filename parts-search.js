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

import { matchesYear } from './csv-import.js';
import {
  PRODUCT_CATEGORIES,
  getCategories,
  getSubcategories,
  isValidCategory,
  isValidSubcategory
} from './product-categories.js';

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

const MAX_SEARCH_CACHE_ENTRIES = 500;
const subcategoryTermsCache = new Map();
const resolvedPartTermsCache = new Map();
const resolvedCategoryTermsCache = new Map();
const normalizedListingCache = new WeakMap();

function setBoundedMap(map, key, value) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_SEARCH_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

export function getSubcategoryTerms(sub) {
  if (SUBCATEGORY_TERMS[sub]) return SUBCATEGORY_TERMS[sub];
  if (subcategoryTermsCache.has(sub)) return subcategoryTermsCache.get(sub);
  const cleaned = String(sub || '').replace(/[()\/,-]/g, ' ').trim();
  const words = cleaned.split(/\s+/).filter(w => w.length > 2);
  const terms = [sub, ...words];
  setBoundedMap(subcategoryTermsCache, sub, terms);
  return terms;
}

export function normalizeSearchValue(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/\s+/g, ' ');
}

function getNormalizedListing(item) {
  if (!item || typeof item !== 'object') {
    return {
      make: '',
      model: '',
      year: '',
      partName: '',
      category: '',
      subcategory: '',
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
  const fitmentEvidence = normalizeSearchValue(item.fitmentEvidence);
  const category = normalizeSearchValue(item.category);
  const subcategory = normalizeSearchValue(item.subcategory);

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
    category,
    subcategory,
    searchFields: [partName, partNumber, make, model, year, fitmentEvidence, category, subcategory]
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

export function filterParts(listings, filters = {}) {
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

  // Retrieve memoized normalized matching terms for static categories/subcategories
  const partTerms = hasPart ? getNormalizedPartTerms(category, part, resolvedPart) : null;
  const categoryTerms = (hasCategory && !hasPart) ? getNormalizedCategoryTerms(category, resolvedCategory) : null;

  const search = normalizeSearchValue(queryText);
  const normMake = normalizeSearchValue(make);
  const normModel = normalizeSearchValue(model);
  const normYear = normalizeSearchValue(year);
  const normResolvedPart = hasPart ? normalizeSearchValue(resolvedPart) : '';
  const normResolvedCategory = hasCategory ? normalizeSearchValue(resolvedCategory) : '';
  const hasMake = Boolean(normMake && normMake !== 'all');
  const hasModel = Boolean(normModel && normModel !== 'all');
  const hasYear = Boolean(normYear && normYear !== 'all');

  return listings.filter(item => {
    const norm = getNormalizedListing(item);
    if (hasMake && norm.make !== normMake) return false;
    if (hasModel && norm.model !== normModel) return false;
    if (hasYear) {
      if (norm.year !== normYear && !matchesYear(item.year, year)) {
        return false;
      }
    }

    if (hasPart) {
      const subcategoryMatch = Boolean(norm.subcategory && norm.subcategory === normResolvedPart);
      const nameMatch = partTerms && partTerms.some(term => norm.partName.includes(term));
      if (!subcategoryMatch && !nameMatch) return false;
    } else if (hasCategory) {
      const categoryMatch = Boolean(norm.category && norm.category === normResolvedCategory);
      const nameMatch = categoryTerms && categoryTerms.some(term => norm.partName.includes(term));
      if (!categoryMatch && !nameMatch) return false;
    }

    if (!search) return true;
    for (let i = 0; i < norm.searchFields.length; i += 1) {
      if (norm.searchFields[i].includes(search)) return true;
    }
    return false;
  });
}
