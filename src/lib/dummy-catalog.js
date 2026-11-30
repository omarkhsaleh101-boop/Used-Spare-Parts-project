// Deterministic Virtual Dummy Catalog for Souq Al-Asli
// Ensures every valid vehicle make (61), model (572), year (1980-2027),
// part category (21), and part type (180) returns realistic sample products
// from diverse sellers without bloating the PostgreSQL database.
//
// Set ENABLE_VIRTUAL_DUMMY_CATALOG = false before public launch to serve
// strictly real Supabase database listings only.

import { PRODUCT_CATEGORIES, getCategories, getSubcategories } from '../../product-categories.js';
import {
  VEHICLE_YEAR_MAX,
  VEHICLE_YEAR_MIN,
  getAllMakes,
  getMakeBySlug,
  getModelsForMake,
  getPopularMakes,
  resolveCanonicalMake,
  resolveCanonicalModel,
  searchMakes,
  searchModels
} from './vehicle-catalog.js';
import {
  LEGACY_CATEGORY_MAP,
  LEGACY_PART_MAP,
  extractSearchIntent
} from '../../parts-search.js';
import { getPartPlaceholderUrl } from './part-placeholders.js';

export const ENABLE_VIRTUAL_DUMMY_CATALOG = true;
export const DUMMY_LISTING_ID_PREFIX = 'dummy-v2__';

export const SEED_SELLERS = Object.freeze([
  {
    id: '8d547606-7e10-4cdb-a311-77ef001711d1',
    storeName: 'الحاج مصطفى لاستيراد قطع الغيار',
    phone: '01099001001',
    location: 'القاهرة، مدينة الحرفيين',
    isVerified: true,
    trackInventory: true,
    warrantyDays: 30,
    deliveryTerms: 'توصيل سريع داخل القاهرة والجيزة خلال 24 ساعة مع فيديو فحص قبل الشحن',
    returnTerms: 'ضمان تجربة 30 يوماً مع حق الاستبدال أو استرداد كامل المبلغ',
    stockedMakes: ['toyota', 'nissan', 'mitsubishi', 'suzuki'],
    stockedModels: { toyota: ['corolla_e170', 'yaris'], nissan: ['sunny_n17'] }
  },
  {
    id: 'e1e08789-2e92-4a0d-9dac-2409a0296c62',
    storeName: 'مركز الفرسان لقطع الغيار',
    phone: '01199001002',
    location: 'القاهرة، مدينة نصر',
    isVerified: true,
    trackInventory: false,
    warrantyDays: 14,
    deliveryTerms: 'شحن في نفس اليوم داخل القاهرة الكبرى والدفع عند الاستلام بعد المعاينة',
    returnTerms: 'ضمان تجربة 14 يوماً ضد أي عيب فني أو عدم مطابقة',
    stockedMakes: ['hyundai', 'kia', 'daewoo', 'chevrolet'],
    stockedModels: { hyundai: ['elantra_md', 'verna'], kia: ['cerato_k3'] }
  },
  {
    id: '48f8605c-f445-4e59-b183-ddbbc10da7fd',
    storeName: 'الأسطى محمد نجم للاستيراد',
    phone: '01299001003',
    location: 'الجيزة، فيصل',
    isVerified: false,
    trackInventory: true,
    warrantyDays: 14,
    deliveryTerms: 'استلام من المحل في فيصل أو توصيل للورشة داخل الجيزة والقاهرة',
    returnTerms: 'ضمان 14 يوماً للتجربة عند الميكانيكي بشرط بقاء الختم',
    stockedMakes: ['bmw', 'mercedes_benz', 'volkswagen', 'skoda'],
    stockedModels: {}
  },
  {
    id: 'b0566a1b-32c3-46f3-bfdf-c6c542e0c4b5',
    storeName: 'العالمية لقطع غيار السيارات',
    phone: '01599001004',
    location: 'الجيزة، 6 أكتوبر',
    isVerified: true,
    trackInventory: false,
    warrantyDays: 21,
    deliveryTerms: 'توصيل مؤمّن لجميع مناطق 6 أكتوبر والجيزة والقاهرة مع مطابقة الكود',
    returnTerms: 'ضمان تجربة 21 يوماً مع استبدال فوري في حال عدم التوافق',
    stockedMakes: ['peugeot', 'renault', 'citroen', 'opel'],
    stockedModels: {}
  },
  {
    id: '373ed33b-bd7f-4ab1-98ca-4f069d6b7d9b',
    storeName: 'النور لقطع الغيار الأصلية',
    phone: '01099001005',
    location: 'القاهرة، المعادي',
    isVerified: false,
    trackInventory: true,
    warrantyDays: 7,
    deliveryTerms: 'توصيل داخل القاهرة الكبرى أو تركيب وفحص بالمعادي',
    returnTerms: 'ضمان فحص وتجربة 7 أيام مع استرجاع فوري',
    stockedMakes: ['chery', 'mg', 'byd', 'geely'],
    stockedModels: {}
  },
  {
    id: '25c271d4-e8b2-47ce-9a82-e8945fc13028',
    storeName: 'الأمانة استيراد اليابان وكوريا',
    phone: '01199001006',
    location: 'الجيزة، المهندسين',
    isVerified: false,
    trackInventory: false,
    warrantyDays: 14,
    deliveryTerms: 'شحن سريع لجميع أنحاء القاهرة والجيزة مع تصوير فيديو كامل قبل الخروج',
    returnTerms: 'ضمان تجربة 14 يوماً شامل الاستبدال أو الاسترجاع',
    stockedMakes: ['honda', 'mazda', 'subaru', 'toyota', 'hyundai'],
    stockedModels: {}
  }
]);

const CATEGORY_META = Object.freeze({
  'محرك': { base: 5200, bg: '0f172a', fg: 'f8fafc' },
  'عفشة': { base: 2600, bg: '1e293b', fg: 'e2e8f0' },
  'كهرباء': { base: 2100, bg: '172554', fg: 'dbeafe' },
  'فرامل': { base: 1650, bg: '3b0764', fg: 'f3e8ff' },
  'زيوت وفلاتر': { base: 650, bg: '064e3b', fg: 'd1fae5' },
  'تكييف': { base: 3400, bg: '0c4a6e', fg: 'e0f2fe' },
  'فوانيس وكشافات': { base: 2900, bg: '451a03', fg: 'fef3c7' },
  'رديتير وتبريد': { base: 2200, bg: '164e63', fg: 'cffafe' },
  'صاج ودوكو': { base: 4600, bg: '3f3f46', fg: 'f4f4f5' },
  'إكسسوارات وقطع بلاستيك': { base: 1100, bg: '1e1b4b', fg: 'e0e7ff' },
  'زجاج ومرايات': { base: 2400, bg: '134e4a', fg: 'ccfbf1' },
  'كمبيوتر سيارات': { base: 3800, bg: '312e81', fg: 'e0e7ff' },
  'إطارات': { base: 3100, bg: '27272a', fg: 'e4e4e7' },
  'بطاريات': { base: 2950, bg: '422006', fg: 'fef9c3' },
  'مفاتيح وريموتات': { base: 1400, bg: '1f2937', fg: 'f3f4f6' },
  'ناقل الحركة (جير)': { base: 9500, bg: '4c0519', fg: 'ffe4e6' },
  'عادم': { base: 2700, bg: '292524', fg: 'f5f5f4' },
  'داخلية وتابلوه': { base: 3300, bg: '3b1d14', fg: 'ffedd5' },
  'أبواب وأقفال': { base: 1450, bg: '14532d', fg: 'dcfce7' },
  'نظام الوقود': { base: 2650, bg: '450a0a', fg: 'fee2e2' },
  'سيور وجنازير': { base: 950, bg: '0f172a', fg: 'bae6fd' }
});

const SOURCES = Object.freeze([
  'وارد اليابان - أصلي استيراد',
  'وارد كوريا - أصلي استيراد',
  'وارد الإمارات - أصلي مفحوص',
  'أوروبي أصلي استيراد',
  'تايواني - درجة أولى ممتازة',
  'أصلي فك من عربية كسر زيرو'
]);

const CONDITIONS = Object.freeze([
  'استيراد كسر زيرو - حالة ممتازة 95%',
  'أصلي مستعمل بحالة المصنع بدون أي إصلاحات',
  'استيراد مفحوص بالكامل وجاهز للتركيب المباشر',
  'جديد بالكرتونة - مطابق للمواصفات القياسية',
  'استيراد نظيف جداً مع فيديو فحص قبل الشحن'
]);

const EVIDENCES = Object.freeze([
  'مختوم برقم القطعة الأصلي ومطابق لرقم الشاسيه (VIN)',
  'فيديو فحص كامل للقطعة وتصوير الكود قبل الشحن',
  'مفحوص على جهاز الاختبار الفني قبل التسليم',
  'مرفق كود القطعة الأصلي للمطابقة مع الميكانيكي قبل الدفع',
  'ضمان مطابقة كامل لرقم الموتور والموديل'
]);

const CATEGORY_LIST = getCategories();
const FEATURED_CATEGORY_INDICES = Object.freeze([0, 1, 2, 3, 5, 6, 7, 15]);
const POPULAR_DEFAULT_VEHICLES = Object.freeze([
  { make: 'toyota', model: 'corolla_e170' },
  { make: 'nissan', model: 'sunny_n17' },
  { make: 'hyundai', model: 'elantra_ad' },
  { make: 'kia', model: 'cerato_yd' },
  { make: 'mitsubishi', model: 'lancer_shark' }
]);

function stableHash(input) {
  let hash = 2166136261;
  const text = String(input || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function buildYearRangeForTarget(rawYear) {
  const cleaned = String(rawYear || '').trim();
  if (/^\d{4}-\d{4}$/.test(cleaned)) {
    const [a, b] = cleaned.split('-').map(Number);
    if (a >= VEHICLE_YEAR_MIN && b <= VEHICLE_YEAR_MAX && a <= b) {
      return `${a}-${b}`;
    }
  }
  const yearNum = Number.parseInt(cleaned, 10);
  if (Number.isInteger(yearNum) && yearNum >= VEHICLE_YEAR_MIN && yearNum <= VEHICLE_YEAR_MAX) {
    const start = Math.max(VEHICLE_YEAR_MIN, yearNum - 3);
    const end = Math.min(VEHICLE_YEAR_MAX, yearNum + 2);
    return `${start}-${end}`;
  }
  return `${VEHICLE_YEAR_MIN}-${VEHICLE_YEAR_MAX}`;
}

function resolveVehicleRecord(makeSlug, modelSlug) {
  const makeRec = getMakeBySlug(makeSlug) || resolveCanonicalMake(makeSlug);
  if (!makeRec) return null;
  const models = getModelsForMake(makeRec.slug);
  let modelRec = null;
  if (modelSlug) {
    modelRec = models.find(m => m.slug === modelSlug)
      || resolveCanonicalModel(makeRec.slug, modelSlug)?.model
      || null;
  }
  if (!modelRec) {
    modelRec = models[0] || null;
  }
  if (!modelRec) return null;
  return { make: makeRec, model: modelRec };
}

function buildVehicleCode(makeSlug, modelSlug) {
  const mk = String(makeSlug || 'CAR').replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase() || 'CAR';
  const md = String(modelSlug || 'MOD').replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase() || 'MOD';
  return `${mk}-${md}`;
}

function resolveCategoryAndSubIndex(rawCategory, rawPart) {
  const mappedCat = (LEGACY_CATEGORY_MAP && LEGACY_CATEGORY_MAP[rawCategory]) || rawCategory || '';
  const mappedPart = (LEGACY_PART_MAP && LEGACY_PART_MAP[rawPart]) || rawPart || '';

  let catIdx = -1;
  if (mappedCat) {
    catIdx = CATEGORY_LIST.indexOf(mappedCat);
    if (catIdx === -1) {
      const lower = mappedCat.toLowerCase().trim();
      catIdx = CATEGORY_LIST.findIndex(c => c.toLowerCase() === lower || c.includes(mappedCat.trim()));
    }
  }

  let subIdx = -1;
  if (mappedPart) {
    if (catIdx >= 0) {
      const subs = getSubcategories(CATEGORY_LIST[catIdx]);
      subIdx = subs.indexOf(mappedPart);
      if (subIdx === -1) {
        subIdx = subs.findIndex(s => s.includes(mappedPart.trim()) || mappedPart.trim().includes(s));
      }
    } else {
      for (let ci = 0; ci < CATEGORY_LIST.length; ci += 1) {
        const subs = getSubcategories(CATEGORY_LIST[ci]);
        const found = subs.indexOf(mappedPart);
        if (found !== -1) {
          catIdx = ci;
          subIdx = found;
          break;
        }
      }
      if (catIdx === -1) {
        for (let ci = 0; ci < CATEGORY_LIST.length; ci += 1) {
          const subs = getSubcategories(CATEGORY_LIST[ci]);
          const found = subs.findIndex(s => s.includes(mappedPart.trim()) || mappedPart.trim().includes(s));
          if (found !== -1) {
            catIdx = ci;
            subIdx = found;
            break;
          }
        }
      }
    }
  }

  return { catIdx, subIdx };
}

/**
 * Deterministically builds a realistic dummy listing matching the exact shape
 * produced by mapListingRowToClient() in supabase-client.js.
 */
export function buildDummyListing({ makeSlug, modelSlug, year = '', catIdx = 0, subIdx = 0, slot = 1 } = {}) {
  const safeCatIdx = Math.max(0, Math.min(CATEGORY_LIST.length - 1, Number(catIdx) || 0));
  const category = CATEGORY_LIST[safeCatIdx];
  const subs = getSubcategories(category);
  const safeSubIdx = Math.max(0, Math.min(Math.max(0, subs.length - 1), Number(subIdx) || 0));
  const subcategory = subs[safeSubIdx] || category;
  const safeSlot = Math.max(1, Math.min(5, Number(slot) || 1));

  const vehicle = resolveVehicleRecord(makeSlug || 'toyota', modelSlug || '');
  if (!vehicle) return null;

  const yearRange = buildYearRangeForTarget(year);
  const seed = stableHash(`${vehicle.make.slug}|${vehicle.model.slug}|${safeCatIdx}|${safeSubIdx}`);
  const sellerIdx = (seed + safeSlot - 1) % SEED_SELLERS.length;
  const seller = SEED_SELLERS[sellerIdx];
  const meta = CATEGORY_META[category] || { base: 2400, bg: '1e293b', fg: 'f8fafc' };

  let basePrice = meta.base;
  if (subcategory === 'موتور كامل' || subcategory === 'جير أوتوماتيك' || subcategory === 'شاسيه') {
    basePrice *= 5.2;
  } else if (
    subcategory === 'جير مانيوال'
    || subcategory === 'تيربو'
    || subcategory === 'كمبيوتر العربية (ECU)'
    || subcategory === 'كمبروسر تكييف'
    || subcategory === 'دركسيون (جريدة)'
    || subcategory === 'تابلوه'
  ) {
    basePrice *= 1.9;
  } else if (
    subcategory.startsWith('فلتر')
    || subcategory.startsWith('غطاء')
    || ['ريلاي', 'كلاكس', 'فيش وسوكتات', 'مسامير جنط', 'بطارية ريموت', 'جلدة إزاز'].includes(subcategory)
  ) {
    basePrice = Math.max(250, Math.round(basePrice * 0.35));
  }

  const priceFactor = 0.78 + (safeSlot * 0.11) + ((seed % 5) * 0.04);
  const price = Math.max(250, Math.round((basePrice * priceFactor) / 50) * 50);
  const quantity = seller.trackInventory ? ((seed + safeSlot) % 8) + 2 : ((seed + safeSlot) % 4) + 1;

  const codePrefix = buildVehicleCode(vehicle.make.slug, vehicle.model.slug);
  const catPad = String(safeCatIdx + 1).padStart(2, '0');
  const subPad = String(safeSubIdx + 1).padStart(2, '0');
  const partNumber = `${codePrefix}-${catPad}${subPad}-${safeSlot}`;
  const makeAr = vehicle.make.ar || vehicle.make.en || vehicle.make.slug;
  const modelAr = vehicle.model.ar || vehicle.model.en || vehicle.model.slug;
  const carAr = `${makeAr} ${modelAr}`.trim();
  const partName = `${subcategory} ${carAr} ${yearRange} أصلي`;
  const photoUrl = getPartPlaceholderUrl({ category, subcategory, partName });
  const id = `${DUMMY_LISTING_ID_PREFIX}${vehicle.make.slug}__${vehicle.model.slug}__${yearRange}__c${safeCatIdx}__s${safeSubIdx}__n${safeSlot}`;

  return {
    id,
    sellerId: seller.id,
    sellerProfileId: seller.id,
    externalKey: id,
    partName,
    partNumber,
    make: vehicle.make.slug,
    model: vehicle.model.slug,
    year: yearRange,
    category,
    subcategory,
    source: SOURCES[(seed + safeSlot - 1) % SOURCES.length],
    fitmentEvidence: EVIDENCES[(seed + safeSlot) % EVIDENCES.length],
    condition: CONDITIONS[(seed + safeSlot - 1) % CONDITIONS.length],
    price,
    quantity,
    reservedQuantity: 0,
    trackInventory: seller.trackInventory,
    warrantyDays: seller.warrantyDays,
    photoUrls: [photoUrl],
    deliveryTerms: seller.deliveryTerms,
    returnTerms: seller.returnTerms,
    sellerName: seller.storeName,
    sellerContact: seller.phone,
    sellerLocation: seller.location,
    sellerIsVerified: seller.isVerified,
    sellerStockedMakes: seller.stockedMakes || [],
    sellerStockedModels: seller.stockedModels || {},
    status: 'approved',
    isAvailable: true,
    rejectionReason: '',
    lastVerifiedDate: '2026-11-29',
    createdAt: '2026-11-29T12:00:00.000Z',
    isVirtualDummy: true
  };
}

/**
 * Reconstructs a virtual dummy listing from its deterministic ID so
 * /product_info_page?id=dummy-v2__... loads full details instantly.
 */
export function getDummyListingById(id) {
  if (!ENABLE_VIRTUAL_DUMMY_CATALOG || typeof id !== 'string' || !id.startsWith(DUMMY_LISTING_ID_PREFIX)) {
    return null;
  }
  const body = id.slice(DUMMY_LISTING_ID_PREFIX.length);
  const parts = body.split('__');
  if (parts.length !== 6) return null;
  const [makeSlug, modelSlug, yearTag, catToken, subToken, slotToken] = parts;
  const catMatch = /^c(\d+)$/.exec(catToken);
  const subMatch = /^s(\d+)$/.exec(subToken);
  const slotMatch = /^n([1-5])$/.exec(slotToken);
  if (!catMatch || !subMatch || !slotMatch) return null;

  return buildDummyListing({
    makeSlug,
    modelSlug,
    year: yearTag === 'all' ? '' : yearTag,
    catIdx: Number(catMatch[1]),
    subIdx: Number(subMatch[1]),
    slot: Number(slotMatch[1])
  });
}

/**
 * Returns the sibling 4 seller offers for a given virtual dummy listing ID
 * (used by /product_info_page to display alternative offers).
 */
export function getSiblingDummyListings(id) {
  const current = getDummyListingById(id);
  if (!current) return [];
  const parts = id.slice(DUMMY_LISTING_ID_PREFIX.length).split('__');
  const [makeSlug, modelSlug, yearTag, catToken, subToken, slotToken] = parts;
  const catIdx = Number(catToken.slice(1));
  const subIdx = Number(subToken.slice(1));
  const currentSlot = Number(slotToken.slice(1));

  const siblings = [];
  for (let slot = 1; slot <= 5; slot += 1) {
    if (slot === currentSlot) continue;
    const item = buildDummyListing({
      makeSlug,
      modelSlug,
      year: yearTag === 'all' ? '' : yearTag,
      catIdx,
      subIdx,
      slot
    });
    if (item) siblings.push(item);
  }
  return siblings;
}

function parseQueryFallbacks(queryText = '') {
  const clean = String(queryText || '').trim();
  if (!clean) return { make: '', model: '', year: '', category: '', part: '', recognized: false };

  const intent = extractSearchIntent(clean, []) || {};
  let make = intent.make || '';
  let model = intent.model || '';
  let year = intent.year || '';
  let category = intent.category || '';
  let part = intent.part || '';

  if (!year) {
    const yearMatch = clean.match(/\b(19[89]\d|20[0-2]\d)\b/);
    if (yearMatch) {
      const y = Number(yearMatch[1]);
      if (y >= VEHICLE_YEAR_MIN && y <= VEHICLE_YEAR_MAX) {
        year = String(y);
      }
    }
  }

  if (!make) {
    const makeHits = searchMakes(clean);
    if (makeHits.length > 0 && makeHits[0].score >= 80) {
      make = makeHits[0].slug;
    }
  }

  if (!model) {
    const modelHits = searchModels(clean, make || '', undefined, { limit: 3 });
    if (modelHits.length > 0 && modelHits[0].score >= 80) {
      make = make || modelHits[0].makeSlug;
      model = modelHits[0].slug;
    }
  }

  if (!category && !part) {
    for (const cat of CATEGORY_LIST) {
      const subs = getSubcategories(cat);
      const matchedSub = subs.find(s => clean.includes(s));
      if (matchedSub) {
        category = cat;
        part = matchedSub;
        break;
      }
      if (clean.includes(cat)) {
        category = cat;
        break;
      }
    }
  }

  const recognized = Boolean(make || model || year || category || part);
  return { make, model, year, category, part, recognized };
}

/**
 * Augments matched listings with deterministic dummy products whenever a valid
 * vehicle/year/category/part filter has fewer than `minResults` real matches.
 * Real database listings are always kept first.
 */
export function augmentListingsWithDummyCatalog(existingMatches = [], filters = {}, { minResults = 5 } = {}) {
  const base = Array.isArray(existingMatches) ? existingMatches : [];
  if (!ENABLE_VIRTUAL_DUMMY_CATALOG) return base;

  const rawMake = String(filters?.make || '').trim();
  const rawModel = String(filters?.model || '').trim();
  const rawYear = String(filters?.year || '').trim();
  const rawCategory = String(filters?.category || '').trim();
  const rawPart = String(filters?.part || '').trim();
  const rawQuery = String(filters?.queryText || filters?.q || '').trim();

  const hasMake = Boolean(rawMake) && rawMake.toLowerCase() !== 'all';
  const hasModel = Boolean(rawModel) && rawModel.toLowerCase() !== 'all';
  const hasYear = Boolean(rawYear) && rawYear.toLowerCase() !== 'all';
  const hasCategory = Boolean(rawCategory) && rawCategory.toLowerCase() !== 'all';
  const hasPart = Boolean(rawPart) && rawPart.toLowerCase() !== 'all';
  const hasStructured = hasMake || hasModel || hasYear || hasCategory || hasPart;

  if (!hasStructured && !rawQuery) {
    return base;
  }

  if (base.length >= minResults) {
    return base;
  }

  const queryParsed = rawQuery ? parseQueryFallbacks(rawQuery) : { recognized: false };
  if (!hasStructured && !queryParsed.recognized) {
    return base;
  }

  const effectiveMakeInput = hasMake ? rawMake : (queryParsed.make || '');
  const effectiveModelInput = hasModel ? rawModel : (queryParsed.model || '');
  const effectiveYear = hasYear ? rawYear : (queryParsed.year || '');
  const effectiveCategory = hasCategory ? rawCategory : (queryParsed.category || '');
  const effectivePart = hasPart ? rawPart : (queryParsed.part || '');

  // Resolve target vehicles (always 1 to 5 vehicles)
  const targetVehicles = [];
  if (effectiveMakeInput) {
    const makeRec = resolveCanonicalMake(effectiveMakeInput) || getMakeBySlug(effectiveMakeInput);
    if (makeRec) {
      if (effectiveModelInput) {
        const resolvedModel = resolveCanonicalModel(makeRec.slug, effectiveModelInput)?.model || null;
        if (resolvedModel) {
          targetVehicles.push({ make: makeRec.slug, model: resolvedModel.slug });
        } else {
          const fallbackModel = getModelsForMake(makeRec.slug)[0];
          if (fallbackModel) targetVehicles.push({ make: makeRec.slug, model: fallbackModel.slug });
        }
      } else {
        const makeModels = getModelsForMake(makeRec.slug);
        for (const m of makeModels.slice(0, 4)) {
          targetVehicles.push({ make: makeRec.slug, model: m.slug });
        }
      }
    }
  } else if (effectiveModelInput) {
    const modelHits = searchModels(effectiveModelInput, '', undefined, { limit: 3 });
    if (modelHits.length > 0) {
      targetVehicles.push({ make: modelHits[0].makeSlug, model: modelHits[0].slug });
    }
  }

  if (targetVehicles.length === 0) {
    for (const v of POPULAR_DEFAULT_VEHICLES) {
      targetVehicles.push(v);
    }
  }

  // Resolve target (catIdx, subIdx) pairs
  const { catIdx, subIdx } = resolveCategoryAndSubIndex(effectiveCategory, effectivePart);
  const generated = [];
  const seenKeys = new Set(
    base.map(item => `${item.sellerId || ''}|${item.make || ''}|${item.model || ''}|${item.subcategory || ''}`)
  );

  const pushUnique = (item) => {
    if (!item) return;
    const key = `${item.sellerId}|${item.make}|${item.model}|${item.subcategory}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    generated.push(item);
  };

  if (catIdx >= 0 && subIdx >= 0) {
    // Specific category + part type: guarantee 5 distinct sellers for this exact type
    const primaryVeh = targetVehicles[0];
    for (let slot = 1; slot <= 5; slot += 1) {
      const veh = targetVehicles.length > 1 ? targetVehicles[(slot - 1) % targetVehicles.length] : primaryVeh;
      pushUnique(buildDummyListing({
        makeSlug: veh.make,
        modelSlug: veh.model,
        year: effectiveYear,
        catIdx,
        subIdx,
        slot
      }));
    }
  } else if (catIdx >= 0) {
    // Specific category, all part types: cover multiple part types with 5 sellers each (up to 15 items)
    const subs = getSubcategories(CATEGORY_LIST[catIdx]);
    const subCount = Math.min(subs.length, 3);
    for (let sIdx = 0; sIdx < subCount; sIdx += 1) {
      for (let slot = 1; slot <= 5; slot += 1) {
        const veh = targetVehicles[(sIdx + slot - 1) % targetVehicles.length];
        pushUnique(buildDummyListing({
          makeSlug: veh.make,
          modelSlug: veh.model,
          year: effectiveYear,
          catIdx,
          subIdx: sIdx,
          slot
        }));
      }
    }
  } else {
    // Vehicle / year search across all categories: populate a rich catalog across 8 key categories
    for (let i = 0; i < FEATURED_CATEGORY_INDICES.length; i += 1) {
      const cIdx = FEATURED_CATEGORY_INDICES[i];
      const subs = getSubcategories(CATEGORY_LIST[cIdx]);
      const slotsPerCat = targetVehicles.length === 1 ? 3 : 2;
      for (let slot = 1; slot <= slotsPerCat; slot += 1) {
        const sIdx = (slot - 1) % Math.max(1, subs.length);
        const veh = targetVehicles[(i + slot - 1) % targetVehicles.length];
        pushUnique(buildDummyListing({
          makeSlug: veh.make,
          modelSlug: veh.model,
          year: effectiveYear,
          catIdx: cIdx,
          subIdx: sIdx,
          slot
        }));
      }
    }
  }

  return [...base, ...generated];
}
