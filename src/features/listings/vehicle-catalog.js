/**
 * Egyptian Market Vehicle Catalog & Bilingual Normalization Utilities
 * Single source of truth loaded from src/data/egypt-vehicles.json
 */
import { formatPartWithPosition } from '../../shared/lib/product-categories.js';

export const POPULAR_MAKE_SLUGS = Object.freeze([
  'nissan',
  'hyundai',
  'toyota',
  'kia',
  'mitsubishi',
  'chevrolet',
  'daewoo',
  'suzuki',
  'chery',
  'mg',
  'renault',
  'peugeot'
]);

export const VEHICLE_YEAR_MAX = 2027;
export const VEHICLE_YEAR_MIN = 1980;

export function getVehicleYears(maxYear = VEHICLE_YEAR_MAX, minYear = VEHICLE_YEAR_MIN) {
  const years = [];
  for (let yr = maxYear; yr >= minYear; yr -= 1) {
    years.push(String(yr));
  }
  return years;
}

const ARABIC_DIGIT_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
};

/**
 * Normalize Arabic and Latin text for forgiving bilingual search & matching:
 * - Converts Eastern Arabic / Persian digits to ASCII digits
 * - Normalizes Arabic letters: أ/إ/آ/ٱ → ا, ة → ه, ى → ي, ؤ → و, ئ → ي
 * - Strips Arabic diacritics (tashkeel) and tatweel (ـ)
 * - Strips Latin combining accents (Citroën → citroen, Elysée → elysee)
 * - Normalizes punctuation/underscores/hyphens to spaces and lowercases
 */
export function normalizeVehicleSearchText(value) {
  return String(value ?? '')
    .trim()
    .replace(/[٠-٩۰-۹]/g, ch => ARABIC_DIGIT_MAP[ch] || ch)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/[_\-/\\().,:+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize a single character while preserving 1-to-1 or 1-to-0 mapping for substring highlight calculation.
 */
function normalizeSingleChar(ch) {
  if (ARABIC_DIGIT_MAP[ch]) return ARABIC_DIGIT_MAP[ch];
  if (/[\u064B-\u065F\u0670\u0640]/.test(ch)) return '';
  if (ch === 'أ' || ch === 'إ' || ch === 'آ' || ch === 'ٱ') return 'ا';
  if (ch === 'ة') return 'ه';
  if (ch === 'ى' || ch === 'ئ') return 'ي';
  if (ch === 'ؤ') return 'و';
  const stripped = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!stripped) return '';
  if (/[_\-/\\().,:+]/.test(stripped)) return ' ';
  return stripped;
}

/**
 * Finds the start and end character offsets in `displayText` that correspond to `rawQuery`
 * under Arabic/Latin normalization. Returns `{ start, end }` or `null` if no match in `displayText`.
 */
export function findNormalizedMatchRange(displayText, rawQuery) {
  const source = String(displayText ?? '');
  const normQuery = normalizeVehicleSearchText(rawQuery);
  if (!source || !normQuery) return null;

  let normSource = '';
  const indexMap = [];
  let prevWasSpace = false;

  for (let i = 0; i < source.length; i += 1) {
    const mapped = normalizeSingleChar(source[i]);
    if (!mapped) continue;
    for (let j = 0; j < mapped.length; j += 1) {
      const c = mapped[j];
      if (/\s/.test(c)) {
        if (normSource.length === 0 || prevWasSpace) continue;
        normSource += ' ';
        indexMap.push(i);
        prevWasSpace = true;
      } else {
        normSource += c;
        indexMap.push(i);
        prevWasSpace = false;
      }
    }
  }
  normSource = normSource.trimEnd();

  const matchIdx = normSource.indexOf(normQuery);
  if (matchIdx === -1) return null;

  const startOriginal = indexMap[matchIdx];
  const endNormIdx = matchIdx + normQuery.length - 1;
  let endOriginal = (indexMap[endNormIdx] ?? startOriginal) + 1;

  // Include any trailing combining marks / Arabic diacritics attached to the last matched character
  while (endOriginal < source.length && /[\u0300-\u036f\u064B-\u065F\u0670]/.test(source[endOriginal])) {
    endOriginal += 1;
  }

  return { start: startOriginal, end: endOriginal };
}

/**
 * Load the JSON dataset once at module initialization (works in Node.js ESM and Browsers).
 */
async function loadCatalogData() {
  try {
    if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
      const { readFile } = await import('node:fs/promises');
      const raw = await readFile(new URL('../../data/egypt-vehicles.json', import.meta.url), 'utf8');
      return JSON.parse(raw);
    }
    const dataUrl = new URL('../../data/egypt-vehicles.json', import.meta.url).href;
    const response = await fetch(dataUrl, { credentials: 'same-origin' });
    if (!response.ok) {
      throw new Error(`Failed to fetch vehicle catalog (${response.status})`);
    }
    return await response.json();
  } catch (err) {
    console.error('[vehicle-catalog] Failed to load egypt-vehicles.json:', err);
    return [];
  }
}

const RAW_CATALOG = await loadCatalogData();

/**
 * Extra Egyptian market & legacy aliases for makes (normalized key → canonical make slug).
 */
const EXTRA_MAKE_ALIASES = Object.freeze({
  'mercedes': 'mercedes_benz',
  'mercedes benz': 'mercedes_benz',
  'merc': 'mercedes_benz',
  'مرسيدس بنز': 'mercedes_benz',
  'vw': 'volkswagen',
  'فولكس': 'volkswagen',
  'فولكس واجن': 'volkswagen',
  'فولكسفاجن': 'volkswagen',
  'chevy': 'chevrolet',
  'شفروليه': 'chevrolet',
  'شيفورليه': 'chevrolet',
  'bm': 'bmw',
  'بي ام': 'bmw',
  'بي ام دابليو': 'bmw',
  'سيتروين': 'citroen',
  'ستروين': 'citroen',
  'اسبرانزا': 'speranza',
  'اسبرنزا': 'speranza',
  'ميتسوبيشى': 'mitsubishi',
  'متسوبيشي': 'mitsubishi',
  'هونداي': 'hyundai',
  'هيونداى': 'hyundai',
  'سانج يونج': 'ssangyong_kgm',
  'ssangyong': 'ssangyong_kgm',
  'kgm': 'ssangyong_kgm',
  'land rover': 'land_rover',
  'لاندروفر': 'land_rover',
  'range rover': 'land_rover',
  'رينج روفر': 'land_rover',
  'alfa romeo': 'alfa_romeo',
  'الفا روميو': 'alfa_romeo',
  'jaecoo': 'jaecoo_omoda',
  'omoda': 'jaecoo_omoda',
  'جايكو': 'jaecoo_omoda',
  'اومودا': 'jaecoo_omoda',
  'dodge': 'dodge_chrysler',
  'chrysler': 'dodge_chrysler',
  'دودج': 'dodge_chrysler',
  'كرايسلر': 'dodge_chrysler',
  'forthing': 'dongfeng',
  'دونج فينج': 'dongfeng',
  'فورثينج': 'dongfeng',
  'glory': 'dfsk',
  'dfsk': 'dfsk',
  'جلوري': 'dfsk',
  'senova': 'senova_faw_lifan',
  'faw': 'senova_faw_lifan',
  'lifan': 'senova_faw_lifan',
  'saipa': 'senova_faw_lifan',
  'سينوفا': 'senova_faw_lifan',
  'فاو': 'senova_faw_lifan',
  'ليفان': 'senova_faw_lifan',
  'سايبا': 'senova_faw_lifan',
  'zeekr': 'zeekr_ev_others',
  'tesla': 'zeekr_ev_others',
  'rox': 'zeekr_ev_others',
  'avatr': 'zeekr_ev_others',
  'deepal': 'zeekr_ev_others',
  'تسلا': 'zeekr_ev_others',
  'زيكر': 'zeekr_ev_others',
  'king long': 'commercial_microbus',
  'golden dragon': 'commercial_microbus',
  'victory': 'commercial_microbus',
  'karry': 'commercial_microbus',
  'كينج لونج': 'commercial_microbus',
  'جولدن دراجون': 'commercial_microbus',
  'فيكتوري': 'commercial_microbus',
  'كاري': 'commercial_microbus',
  'ds': 'ds',
  'ds automobiles': 'ds'
});

/**
 * Legacy generic model families that exist in older Supabase listings or CSV files
 * before generation-specific model slugs (e.g., `corolla` vs `corolla_e170`).
 */
const LEGACY_MODEL_FAMILIES = Object.freeze([
  {
    familyKey: 'toyota:corolla',
    makeSlug: 'toyota',
    legacySlugs: ['corolla'],
    en: 'Corolla',
    ar: 'كورولا',
    aliases: ['corolla', 'كورولا', 'كرولا'],
    memberSlugs: ['corolla_classic', 'corolla_e120', 'corolla_e150', 'corolla_e170', 'corolla_e210'],
    yearRanges: [
      { slug: 'corolla_classic', min: 1980, max: 2001 },
      { slug: 'corolla_e120', min: 2002, max: 2007 },
      { slug: 'corolla_e150', min: 2008, max: 2013 },
      { slug: 'corolla_e170', min: 2014, max: 2019 },
      { slug: 'corolla_e210', min: 2020, max: 2030 }
    ]
  },
  {
    familyKey: 'hyundai:elantra',
    makeSlug: 'hyundai',
    legacySlugs: ['elantra'],
    en: 'Elantra',
    ar: 'إلنترا',
    aliases: ['elantra', 'النترا', 'الينترا'],
    memberSlugs: ['elantra_xd', 'elantra_hd', 'elantra_md', 'elantra_ad', 'elantra_cn7'],
    yearRanges: [
      { slug: 'elantra_xd', min: 1995, max: 2006 },
      { slug: 'elantra_hd', min: 2007, max: 2011 },
      { slug: 'elantra_md', min: 2012, max: 2016 },
      { slug: 'elantra_ad', min: 2017, max: 2020 },
      { slug: 'elantra_cn7', min: 2021, max: 2030 }
    ]
  },
  {
    familyKey: 'hyundai:accent',
    makeSlug: 'hyundai',
    legacySlugs: ['accent'],
    en: 'Accent',
    ar: 'أكسنت',
    aliases: ['accent', 'اكسنت'],
    memberSlugs: ['accent_old', 'accent_rb', 'accent_hci'],
    yearRanges: [
      { slug: 'accent_old', min: 1994, max: 2010 },
      { slug: 'accent_rb', min: 2011, max: 2018 },
      { slug: 'accent_hci', min: 2019, max: 2030 }
    ]
  },
  {
    familyKey: 'hyundai:tucson',
    makeSlug: 'hyundai',
    legacySlugs: ['tucson'],
    en: 'Tucson',
    ar: 'توسان',
    aliases: ['tucson', 'توسان'],
    memberSlugs: ['tucson_tl', 'tucson_nx4'],
    yearRanges: [
      { slug: 'tucson_tl', min: 2004, max: 2020 },
      { slug: 'tucson_nx4', min: 2021, max: 2030 }
    ]
  },
  {
    familyKey: 'nissan:sunny',
    makeSlug: 'nissan',
    legacySlugs: ['sunny'],
    en: 'Sunny',
    ar: 'صني',
    aliases: ['sunny', 'صني', 'صنى'],
    memberSlugs: ['sunny_n16', 'sunny_n17'],
    yearRanges: [
      { slug: 'sunny_n16', min: 1998, max: 2012 },
      { slug: 'sunny_n17', min: 2013, max: 2030 }
    ]
  },
  {
    familyKey: 'kia:cerato',
    makeSlug: 'kia',
    legacySlugs: ['cerato'],
    en: 'Cerato',
    ar: 'سيراتو',
    aliases: ['cerato', 'سيراتو', 'سراتو'],
    memberSlugs: ['cerato_old', 'cerato_td', 'cerato_yd', 'grand_cerato'],
    yearRanges: [
      { slug: 'cerato_old', min: 2004, max: 2008 },
      { slug: 'cerato_td', min: 2009, max: 2013 },
      { slug: 'cerato_yd', min: 2014, max: 2018 },
      { slug: 'grand_cerato', min: 2019, max: 2030 }
    ]
  },
  {
    familyKey: 'mitsubishi:lancer',
    makeSlug: 'mitsubishi',
    legacySlugs: ['lancer'],
    en: 'Lancer',
    ar: 'لانسر',
    aliases: ['lancer', 'لانسر'],
    memberSlugs: ['lancer_classic', 'lancer_crystala', 'lancer_boma', 'lancer_shark'],
    yearRanges: [
      { slug: 'lancer_classic', min: 1988, max: 1996 },
      { slug: 'lancer_crystala', min: 1997, max: 2003 },
      { slug: 'lancer_boma', min: 2004, max: 2013 },
      { slug: 'lancer_shark', min: 2014, max: 2030 }
    ]
  },
  {
    familyKey: 'chevrolet:optra',
    makeSlug: 'chevrolet',
    legacySlugs: ['optra'],
    en: 'Optra',
    ar: 'أوبترا',
    aliases: ['optra', 'اوبترا'],
    memberSlugs: ['optra_old', 'optra_new'],
    yearRanges: [
      { slug: 'optra_old', min: 2004, max: 2013 },
      { slug: 'optra_new', min: 2014, max: 2030 }
    ]
  },
  {
    familyKey: 'skoda:octavia',
    makeSlug: 'skoda',
    legacySlugs: ['octavia'],
    en: 'Octavia',
    ar: 'أوكتافيا',
    aliases: ['octavia', 'اوكتافيا', 'اكتافيا'],
    memberSlugs: ['octavia_a4', 'octavia_a5', 'octavia_fantasia', 'octavia_a7', 'octavia_a8'],
    yearRanges: [
      { slug: 'octavia_a4', min: 1997, max: 2004 },
      { slug: 'octavia_a5', min: 2005, max: 2009 },
      { slug: 'octavia_fantasia', min: 2010, max: 2013 },
      { slug: 'octavia_a7', min: 2014, max: 2020 },
      { slug: 'octavia_a8', min: 2021, max: 2030 }
    ]
  },
  {
    familyKey: 'daewoo:nubira',
    makeSlug: 'daewoo',
    legacySlugs: ['nubira'],
    en: 'Nubira',
    ar: 'نوبيرا',
    aliases: ['nubira', 'نوبيرا'],
    memberSlugs: ['nubira_1', 'nubira_2'],
    yearRanges: [
      { slug: 'nubira_1', min: 1997, max: 2000 },
      { slug: 'nubira_2', min: 2001, max: 2012 }
    ]
  },
  {
    familyKey: 'geely:emgrand',
    makeSlug: 'geely',
    legacySlugs: ['emgrand'],
    en: 'Emgrand',
    ar: 'إمجراند',
    aliases: ['emgrand', 'امجراند'],
    memberSlugs: ['emgrand_7', 'emgrand_new'],
    yearRanges: [
      { slug: 'emgrand_7', min: 2012, max: 2020 },
      { slug: 'emgrand_new', min: 2021, max: 2030 }
    ]
  },
  {
    familyKey: 'chery:tiggo',
    makeSlug: 'chery',
    legacySlugs: ['tiggo'],
    en: 'Tiggo',
    ar: 'تيجو',
    aliases: ['tiggo', 'تيجو'],
    memberSlugs: ['tiggo_3', 'tiggo_4_pro', 'tiggo_7', 'tiggo_7_pro', 'tiggo_8', 'tiggo_8_pro'],
    yearRanges: []
  },
  {
    familyKey: 'mercedes_benz:c_class',
    makeSlug: 'mercedes_benz',
    legacySlugs: ['c-class', 'c_class', 'c class'],
    en: 'C-Class',
    ar: 'C-Class',
    aliases: ['c class', 'c-class', 'c_class', 'سي كلاس'],
    memberSlugs: ['c180', 'c200', 'c250_c300'],
    yearRanges: []
  },
  {
    familyKey: 'mercedes_benz:e_class',
    makeSlug: 'mercedes_benz',
    legacySlugs: ['e-class', 'e_class', 'e class'],
    en: 'E-Class',
    ar: 'E-Class',
    aliases: ['e class', 'e-class', 'e_class', 'اي كلاس'],
    memberSlugs: ['e180', 'e200', 'e240_e250_e300'],
    yearRanges: []
  },
  {
    familyKey: 'bmw:3_series',
    makeSlug: 'bmw',
    legacySlugs: ['316', '316i', '318', '318i', '320', '320i', '330i'],
    en: '3 Series',
    ar: 'الفئة الثالثة',
    aliases: ['316', '316i', '318', '318i', '320', '320i', '330i', '3 series', 'الفئه الثالثه'],
    memberSlugs: ['3_series'],
    yearRanges: []
  },
  {
    familyKey: 'bmw:5_series',
    makeSlug: 'bmw',
    legacySlugs: ['520', '520i', '523i', '525i', '530i'],
    en: '5 Series',
    ar: 'الفئة الخامسة',
    aliases: ['520', '520i', '523i', '525i', '530i', '5 series', 'الفئه الخامسه'],
    memberSlugs: ['5_series'],
    yearRanges: []
  }
]);

// Build pre-indexed lookup structures
const MAKES_BY_SLUG = new Map();
const MAKE_NORM_INDEX = new Map(); // normalized token -> make entry
const MODELS_BY_KEY = new Map(); // `${makeSlug}:${modelSlug}` -> { make, model }
const MODELS_BY_MAKE = new Map(); // makeSlug -> model entries[]
const MODEL_NORM_INDEX_BY_MAKE = new Map(); // makeSlug -> Map(normText -> model entry)
const ALL_MODELS_FLAT = [];
const MODEL_SLUG_TO_FAMILY = new Map(); // `${makeSlug}:${modelSlug}` -> family
const LEGACY_FAMILY_BY_MAKE_ALIAS = new Map(); // `${makeSlug}:${normAlias}` -> family
const LEGACY_FAMILY_BY_ALIAS = new Map(); // normAlias -> family (unique ones)

for (const makeRaw of RAW_CATALOG) {
  if (!makeRaw?.slug) continue;
  const make = Object.freeze({
    slug: makeRaw.slug,
    en: makeRaw.en || makeRaw.slug,
    ar: makeRaw.ar || makeRaw.en || makeRaw.slug,
    normSlug: normalizeVehicleSearchText(makeRaw.slug),
    normEn: normalizeVehicleSearchText(makeRaw.en),
    normAr: normalizeVehicleSearchText(makeRaw.ar),
    models: (Array.isArray(makeRaw.models) ? makeRaw.models : []).map(modelRaw => Object.freeze({
      slug: modelRaw.slug,
      en: modelRaw.en || modelRaw.slug,
      ar: modelRaw.ar || modelRaw.en || modelRaw.slug,
      makeSlug: makeRaw.slug,
      normSlug: normalizeVehicleSearchText(modelRaw.slug),
      normEn: normalizeVehicleSearchText(modelRaw.en),
      normAr: normalizeVehicleSearchText(modelRaw.ar)
    }))
  });

  MAKES_BY_SLUG.set(make.slug, make);
  MODELS_BY_MAKE.set(make.slug, make.models);

  const registerMakeKey = key => {
    const norm = normalizeVehicleSearchText(key);
    if (norm && !MAKE_NORM_INDEX.has(norm)) {
      MAKE_NORM_INDEX.set(norm, make);
    }
  };
  registerMakeKey(make.slug);
  registerMakeKey(make.en);
  registerMakeKey(make.ar);
  // Register slash-separated sub-brands like "Dongfeng / Forthing"
  for (const part of String(make.en).split('/')) registerMakeKey(part);
  for (const part of String(make.ar).split('/')) registerMakeKey(part);

  const perMakeIndex = new Map();
  MODEL_NORM_INDEX_BY_MAKE.set(make.slug, perMakeIndex);

  const registerModelKey = (key, model) => {
    const norm = normalizeVehicleSearchText(key);
    if (norm && !perMakeIndex.has(norm)) {
      perMakeIndex.set(norm, model);
    }
  };

  for (const model of make.models) {
    MODELS_BY_KEY.set(`${make.slug}:${model.slug}`, { make, model });
    ALL_MODELS_FLAT.push({ make, model });
    registerModelKey(model.slug, model);
    registerModelKey(model.en, model);
    registerModelKey(model.ar, model);
  }
}

for (const [alias, targetSlug] of Object.entries(EXTRA_MAKE_ALIASES)) {
  const make = MAKES_BY_SLUG.get(targetSlug);
  const norm = normalizeVehicleSearchText(alias);
  if (make && norm && !MAKE_NORM_INDEX.has(norm)) {
    MAKE_NORM_INDEX.set(norm, make);
  }
}

for (const family of LEGACY_MODEL_FAMILIES) {
  for (const memberSlug of family.memberSlugs) {
    MODEL_SLUG_TO_FAMILY.set(`${family.makeSlug}:${memberSlug}`, family);
  }
  for (const alias of [...family.legacySlugs, ...family.aliases, family.en, family.ar]) {
    const norm = normalizeVehicleSearchText(alias);
    if (!norm) continue;
    LEGACY_FAMILY_BY_MAKE_ALIAS.set(`${family.makeSlug}:${norm}`, family);
    if (!LEGACY_FAMILY_BY_ALIAS.has(norm)) {
      LEGACY_FAMILY_BY_ALIAS.set(norm, family);
    }
  }
}

// Register stripped parenthetical short names (e.g. "Sunny N17 (الشكل الجديد)" -> "صني n17")
// ONLY when unambiguous within the make and not a multi-generation legacy family alias.
for (const make of MAKES_BY_SLUG.values()) {
  const perMakeIndex = MODEL_NORM_INDEX_BY_MAKE.get(make.slug);
  const shortCounts = new Map();
  const shortPairs = [];
  for (const model of make.models) {
    const shortEn = normalizeVehicleSearchText(String(model.en).replace(/\([^)]*\)/g, ''));
    const shortAr = normalizeVehicleSearchText(String(model.ar).replace(/\([^)]*\)/g, ''));
    for (const s of new Set([shortEn, shortAr].filter(Boolean))) {
      shortCounts.set(s, (shortCounts.get(s) || 0) + 1);
      shortPairs.push([s, model]);
    }
  }
  for (const [shortKey, model] of shortPairs) {
    if (shortCounts.get(shortKey) !== 1) continue;
    if (LEGACY_FAMILY_BY_MAKE_ALIAS.has(`${make.slug}:${shortKey}`)) continue;
    if (!perMakeIndex.has(shortKey)) {
      perMakeIndex.set(shortKey, model);
    }
  }
}

export function getActiveLanguage(explicitLang) {
  if (explicitLang === 'en' || explicitLang === 'ar') return explicitLang;
  if (typeof document !== 'undefined' && document?.documentElement) {
    return document.documentElement.lang === 'en' ? 'en' : 'ar';
  }
  return 'ar';
}

export function getAllMakes() {
  return Array.from(MAKES_BY_SLUG.values());
}

export function getMakeBySlug(slug) {
  if (!slug) return null;
  return MAKES_BY_SLUG.get(String(slug).trim().toLowerCase()) || resolveCanonicalMake(slug);
}

export function getModelsForMake(makeInput) {
  const make = resolveCanonicalMake(makeInput);
  return make ? (MODELS_BY_MAKE.get(make.slug) || []) : [];
}

export function getAllModelsWithMake() {
  return ALL_MODELS_FLAT;
}

export function getPopularMakes() {
  const result = [];
  for (const slug of POPULAR_MAKE_SLUGS) {
    const make = MAKES_BY_SLUG.get(slug);
    if (make) result.push(make);
  }
  return result;
}

export function getOtherMakes(lang) {
  const activeLang = getActiveLanguage(lang);
  const popularSet = new Set(POPULAR_MAKE_SLUGS);
  return getAllMakes()
    .filter(make => !popularSet.has(make.slug))
    .sort((a, b) => {
      const aLabel = activeLang === 'en' ? a.en : a.ar;
      const bLabel = activeLang === 'en' ? b.en : b.ar;
      return aLabel.localeCompare(bLabel, activeLang === 'en' ? 'en' : 'ar');
    });
}

/**
 * Resolves any raw make string (slug, Arabic, English, Egyptian spelling) to its canonical Make entry.
 */
export function resolveCanonicalMake(input) {
  const raw = String(input ?? '').trim();
  if (!raw || raw.toLowerCase() === 'all') return null;
  const direct = MAKES_BY_SLUG.get(raw.toLowerCase());
  if (direct) return direct;
  const norm = normalizeVehicleSearchText(raw);
  if (!norm) return null;
  if (MAKE_NORM_INDEX.has(norm)) return MAKE_NORM_INDEX.get(norm);
  // Try hyphen-to-underscore slug conversion
  const underscored = norm.replace(/\s+/g, '_');
  if (MAKES_BY_SLUG.has(underscored)) return MAKES_BY_SLUG.get(underscored);
  return null;
}

function extractFirstYearFromInput(yearInput) {
  const match = String(yearInput ?? '').replace(/[٠-٩۰-۹]/g, ch => ARABIC_DIGIT_MAP[ch] || ch).match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Resolves a model string (optionally scoped to a make and/or year) to a canonical model entry or legacy family.
 * Returns:
 * - `{ make, model, isLegacyFamily: false }` if matched to an exact catalog model
 * - `{ make, family, isLegacyFamily: true }` if matched to a legacy generic family (e.g. "corolla" without generation)
 * - `null` if unknown
 */
export function resolveCanonicalModel(makeInput, modelInput, { year = null, inferGenerationFromYear = false } = {}) {
  const rawModel = String(modelInput ?? '').trim();
  if (!rawModel || rawModel.toLowerCase() === 'all') return null;

  const normModel = normalizeVehicleSearchText(rawModel);
  if (!normModel) return null;

  const make = resolveCanonicalMake(makeInput);
  if (make) {
    // 1. Direct slug hit within make
    const directKey = `${make.slug}:${rawModel.toLowerCase()}`;
    if (MODELS_BY_KEY.has(directKey)) {
      return { ...MODELS_BY_KEY.get(directKey), isLegacyFamily: false };
    }
    const underscoredKey = `${make.slug}:${normModel.replace(/\s+/g, '_')}`;
    if (MODELS_BY_KEY.has(underscoredKey)) {
      return { ...MODELS_BY_KEY.get(underscoredKey), isLegacyFamily: false };
    }
    // 2. Exact normalized en/ar/short hit within make
    const perMakeIndex = MODEL_NORM_INDEX_BY_MAKE.get(make.slug);
    if (perMakeIndex && perMakeIndex.has(normModel)) {
      return { make, model: perMakeIndex.get(normModel), isLegacyFamily: false };
    }
    // 3. Check if this matches a legacy generic family (e.g. "corolla", "النترا", "سيراتو", "316")
    const family = LEGACY_FAMILY_BY_MAKE_ALIAS.get(`${make.slug}:${normModel}`);
    if (family) {
      if (family.memberSlugs.length === 1) {
        const single = MODELS_BY_KEY.get(`${make.slug}:${family.memberSlugs[0]}`);
        if (single) return { ...single, isLegacyFamily: false };
      }
      if (inferGenerationFromYear && year) {
        const yr = extractFirstYearFromInput(year);
        if (yr !== null && family.yearRanges.length > 0) {
          const hit = family.yearRanges.find(r => yr >= r.min && yr <= r.max);
          if (hit) {
            const genEntry = MODELS_BY_KEY.get(`${make.slug}:${hit.slug}`);
            if (genEntry) return { ...genEntry, isLegacyFamily: false };
          }
        }
      }
      return { make, family, isLegacyFamily: true };
    }
    // 4. Token-contained match within make (e.g., "بومة" -> lancer_boma, "كريستالة" -> lancer_crystala, "شارك" -> lancer_shark, "فانتازيا" -> octavia_fantasia)
    const models = MODELS_BY_MAKE.get(make.slug) || [];
    const tokens = normModel.split(' ').filter(Boolean);
    const tokenHits = models.filter(m => {
      const hay = `${m.normSlug} ${m.normEn} ${m.normAr}`;
      return tokens.every(t => hay.includes(t));
    });
    if (tokenHits.length === 1) {
      return { make, model: tokenHits[0], isLegacyFamily: false };
    }
    return null;
  }

  // No make provided: search across all models for an unambiguous exact match
  const exactMatches = [];
  for (const item of ALL_MODELS_FLAT) {
    const perMakeIndex = MODEL_NORM_INDEX_BY_MAKE.get(item.make.slug);
    if (perMakeIndex && perMakeIndex.get(normModel) === item.model) {
      exactMatches.push(item);
    }
  }
  if (exactMatches.length === 1) {
    return { ...exactMatches[0], isLegacyFamily: false };
  }

  const globalFamily = LEGACY_FAMILY_BY_ALIAS.get(normModel);
  if (globalFamily) {
    const familyMake = MAKES_BY_SLUG.get(globalFamily.makeSlug);
    if (familyMake) {
      if (globalFamily.memberSlugs.length === 1) {
        const single = MODELS_BY_KEY.get(`${familyMake.slug}:${globalFamily.memberSlugs[0]}`);
        if (single) return { ...single, isLegacyFamily: false };
      }
      if (inferGenerationFromYear && year) {
        const yr = extractFirstYearFromInput(year);
        if (yr !== null && globalFamily.yearRanges.length > 0) {
          const hit = globalFamily.yearRanges.find(r => yr >= r.min && yr <= r.max);
          if (hit) {
            const genEntry = MODELS_BY_KEY.get(`${familyMake.slug}:${hit.slug}`);
            if (genEntry) return { ...genEntry, isLegacyFamily: false };
          }
        }
      }
      return { make: familyMake, family: globalFamily, isLegacyFamily: true };
    }
  }

  return null;
}

/**
 * Normalizes raw make + model + optional year inputs into canonical slugs for CSV import & standardization.
 */
export function resolveCanonicalVehicle(makeInput, modelInput, { year = null, inferGenerationFromYear = false } = {}) {
  const makeEntry = resolveCanonicalMake(makeInput);
  const modelRes = resolveCanonicalModel(makeEntry ? makeEntry.slug : makeInput, modelInput, { year, inferGenerationFromYear });

  const resolvedMake = makeEntry || modelRes?.make || null;
  let canonicalModelSlug = String(modelInput ?? '').trim();
  if (modelRes) {
    if (!modelRes.isLegacyFamily && modelRes.model) {
      canonicalModelSlug = modelRes.model.slug;
    } else if (modelRes.isLegacyFamily && modelRes.family) {
      canonicalModelSlug = modelRes.family.legacySlugs[0];
    }
  }

  return {
    makeSlug: resolvedMake ? resolvedMake.slug : String(makeInput ?? '').trim(),
    modelSlug: canonicalModelSlug,
    makeEntry: resolvedMake,
    modelEntry: modelRes && !modelRes.isLegacyFamily ? modelRes.model : null,
    legacyFamily: modelRes && modelRes.isLegacyFamily ? modelRes.family : null
  };
}

/**
 * Known generation year range for a model, from LEGACY_MODEL_FAMILIES
 * yearRanges (e.g. corolla_e150 -> 2008-2013, sunny_n16 -> 1998-2012).
 * A legacy generic model ("corolla") returns the union across its
 * generations. Returns { min, max, slug } or null when unknown — callers
 * then apply universal sanity only, never an invented range.
 */
export function getModelGenerationYearRange(makeInput, modelInput) {
  const resolved = resolveCanonicalModel(makeInput, modelInput);
  if (!resolved) return null;
  if (resolved.isLegacyFamily && resolved.family) {
    const ranges = resolved.family.yearRanges || [];
    if (!ranges.length) return null;
    return {
      min: Math.min(...ranges.map(r => r.min)),
      max: Math.max(...ranges.map(r => r.max)),
      slug: resolved.family.legacySlugs[0]
    };
  }
  const model = resolved.model;
  if (!model?.slug) return null;
  const family = MODEL_SLUG_TO_FAMILY.get(`${resolved.make.slug}:${model.slug}`);
  const range = family?.yearRanges?.find(r => r.slug === model.slug);
  return range ? { min: range.min, max: range.max, slug: model.slug } : null;
}

function titleCaseFallback(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  // If it looks like a lowercase ASCII slug (e.g. "kia" or "grand_cerato"), humanize it cleanly
  if (/^[a-z0-9_\-\s]+$/.test(trimmed)) {
    return trimmed
      .replace(/[_-]+/g, ' ')
      .replace(/\b[a-z]/g, ch => ch.toUpperCase());
  }
  return trimmed;
}

/**
 * Returns the localized display label for a Make (ar when Arabic, en when English).
 * Never displays raw lowercase slugs like "kia" or "mercedes_benz".
 */
export function getMakeLabel(makeInput, lang) {
  const raw = String(makeInput ?? '').trim();
  if (!raw || raw.toLowerCase() === 'all') return '';
  const activeLang = getActiveLanguage(lang);
  const make = resolveCanonicalMake(raw);
  if (make) {
    return activeLang === 'en' ? make.en : make.ar;
  }
  return titleCaseFallback(raw);
}

/**
 * Returns the localized display label for a Model (ar when Arabic, en when English).
 * Never displays raw lowercase slugs like "cerato" or "corolla_e170".
 */
export function getModelLabel(makeInput, modelInput, lang) {
  const raw = String(modelInput ?? '').trim();
  if (!raw || raw.toLowerCase() === 'all') return '';
  const activeLang = getActiveLanguage(lang);
  const resolved = resolveCanonicalModel(makeInput, raw);
  if (resolved) {
    if (!resolved.isLegacyFamily && resolved.model) {
      return activeLang === 'en' ? resolved.model.en : resolved.model.ar;
    }
    if (resolved.isLegacyFamily && resolved.family) {
      return activeLang === 'en' ? resolved.family.en : resolved.family.ar;
    }
  }
  return titleCaseFallback(raw);
}

function normalizeAsciiDigits(value) {
  return String(value ?? '').replace(/[٠-٩۰-۹]/g, ch => ARABIC_DIGIT_MAP[ch] || ch).trim();
}

function extractEmbeddedYearSpan(label) {
  const clean = normalizeAsciiDigits(label);
  const rangeMatch = clean.match(/\b(19\d{2}|20\d{2})\s*[-–]\s*(19\d{2}|20\d{2})\b/);
  if (rangeMatch) {
    const min = Number(rangeMatch[1]);
    const max = Number(rangeMatch[2]);
    return { min: Math.min(min, max), max: Math.max(min, max), text: rangeMatch[0] };
  }
  const plusMatch = clean.match(/\b(19\d{2}|20\d{2})\s*\+/);
  if (plusMatch) {
    return { min: Number(plusMatch[1]), max: 9999, text: plusMatch[0] };
  }
  return null;
}

/**
 * Formats a full vehicle label (Make + Model + optional Year) in the active language.
 * Deduplicates and suppresses conflicting year ranges when the model already specifies a generation span.
 */
export function formatVehicleDisplay({ make = '', model = '', year = '', lang: optLang } = {}, lang) {
  const effectiveLang = lang ?? optLang;
  const makeLabel = getMakeLabel(make, effectiveLang);
  let modelLabel = getModelLabel(make, model, effectiveLang);
  let yearLabel = normalizeAsciiDigits(year);
  if (yearLabel.toLowerCase() === 'all') yearLabel = '';

  // Clean accidental duplicate parenthesized year ranges inside raw model strings
  const allYearSpans = [...normalizeAsciiDigits(modelLabel).matchAll(/\(\s*(?:[^)]*?\b)?((?:19|20)\d{2}\s*(?:[-–]\s*(?:19|20)\d{2}|\+))\s*\)/g)];
  if (allYearSpans.length > 1) {
    const seen = new Set();
    let idx = 0;
    modelLabel = modelLabel.replace(/\(\s*(?:[^)]*?\b)?((?:[12٠-٩۰-۹][0-9٠-٩۰-۹]{3})\s*(?:[-–]\s*(?:[12٠-٩۰-۹][0-9٠-٩۰-۹]{3})|\+))\s*\)/g, full => {
      idx += 1;
      const key = normalizeAsciiDigits(full);
      if (idx === 1 && !seen.has(key)) {
        seen.add(key);
        return full;
      }
      return '';
    }).replace(/\s{2,}/g, ' ').trim();
  }

  let effectiveYear = yearLabel;
  if (effectiveYear && modelLabel) {
    const modelSpan = extractEmbeddedYearSpan(modelLabel);
    const normModel = normalizeVehicleSearchText(modelLabel);
    const normYear = normalizeVehicleSearchText(effectiveYear);
    if (normYear && normModel.includes(normYear)) {
      effectiveYear = '';
    } else if (modelSpan) {
      const yearIsRangeOrList = /[-–+,،/]/.test(effectiveYear) || /\b(?:19|20)\d{2}\b.*\b(?:19|20)\d{2}\b/.test(effectiveYear);
      if (yearIsRangeOrList) {
        effectiveYear = '';
      } else {
        const singleYearMatch = effectiveYear.match(/^(19\d{2}|20\d{2})$/);
        if (singleYearMatch) {
          const yr = Number(singleYearMatch[1]);
          if (yr < modelSpan.min || yr > modelSpan.max) {
            effectiveYear = '';
          }
        }
      }
    }
  }

  return [makeLabel, modelLabel, effectiveYear]
    .filter(Boolean)
    .join(' ');
}

/**
 * Builds a default listing title from structured part & vehicle fields
 * when a seller leaves the optional free-text part name blank.
 * Example: { subcategory: 'تيل فرامل خلفي', make: 'hyundai', model: 'elantra_hd', year: '2023-2024' }
 * -> 'تيل فرامل خلفي هيونداي إلنترا HD 2023-2024'
 */
export function buildDefaultPartName({
  subcategory = '',
  category = '',
  position = '',
  make = '',
  model = '',
  year = '',
  lang = 'ar'
} = {}) {
  const basePart = String(subcategory || category || '').trim();
  const partLabel = position ? formatPartWithPosition(basePart, position, lang) : basePart;
  const vehicleLabel = formatVehicleDisplay({ make, model, year, lang });
  return [partLabel, vehicleLabel].filter(Boolean).join(' ').trim();
}

/**
 * Returns the explicit part name if provided, otherwise generates one from the structured details.
 */
export function resolvePartName(customPartName, details = {}) {
  const explicit = String(customPartName ?? '').trim();
  if (explicit) return explicit;
  return buildDefaultPartName(details);
}

/**
 * Returns all case-insensitive string variants to query PostgREST `ilike` against `listings.make`
 * so both canonical slugs and legacy English/Arabic rows match seamlessly.
 */
export function getMakeQueryVariants(makeInput) {
  const raw = String(makeInput ?? '').trim();
  if (!raw || raw.toLowerCase() === 'all') return [];
  const variants = new Set([raw]);
  const make = resolveCanonicalMake(raw);
  if (make) {
    variants.add(make.slug);
    variants.add(make.slug.replace(/_/g, '-'));
    variants.add(make.slug.replace(/_/g, ' '));
    variants.add(make.en);
    variants.add(make.ar);
    for (const part of String(make.en).split('/')) {
      const p = part.trim();
      if (p.length >= 2) variants.add(p);
    }
    for (const part of String(make.ar).split('/')) {
      const p = part.trim();
      if (p.length >= 2) variants.add(p);
    }
    for (const [alias, target] of Object.entries(EXTRA_MAKE_ALIASES)) {
      if (target === make.slug && alias.length >= 2) {
        variants.add(alias);
      }
    }
  }
  return Array.from(variants).filter(Boolean);
}

/**
 * Returns all case-insensitive string variants to query PostgREST `ilike` against `listings.model`
 * maintaining 100% backward compatibility with existing legacy rows (`corolla`, `cerato`, `sunny`, Arabic names, etc.).
 */
export function getModelQueryVariants(makeInput, modelInput) {
  const raw = String(modelInput ?? '').trim();
  if (!raw || raw.toLowerCase() === 'all') return [];
  const variants = new Set([raw]);
  const resolved = resolveCanonicalModel(makeInput, raw);
  if (resolved) {
    if (!resolved.isLegacyFamily && resolved.model) {
      const { make, model } = resolved;
      variants.add(model.slug);
      variants.add(model.slug.replace(/_/g, '-'));
      variants.add(model.slug.replace(/_/g, ' '));
      variants.add(model.en);
      variants.add(model.ar);
      const shortEn = model.en.replace(/\([^)]*\)/g, '').trim();
      const shortAr = model.ar.replace(/\([^)]*\)/g, '').trim();
      if (shortEn) variants.add(shortEn);
      if (shortAr) variants.add(shortAr);
      // Include legacy generic family tokens so selecting e.g. `corolla_e170` also matches legacy rows saved as `corolla` / `كورولا`
      const family = MODEL_SLUG_TO_FAMILY.get(`${make.slug}:${model.slug}`);
      if (family) {
        for (const token of [...family.legacySlugs, ...family.aliases, family.en, family.ar]) {
          if (token) variants.add(token);
        }
      }
    } else if (resolved.isLegacyFamily && resolved.family) {
      const { make, family } = resolved;
      for (const token of [...family.legacySlugs, ...family.aliases, family.en, family.ar]) {
        if (token) variants.add(token);
      }
      // Filtering by legacy generic `corolla` should match all `corolla_*` rows too
      for (const memberSlug of family.memberSlugs) {
        const member = MODELS_BY_KEY.get(`${make.slug}:${memberSlug}`)?.model;
        if (member) {
          variants.add(member.slug);
          variants.add(member.en);
          variants.add(member.ar);
        }
      }
    }
  }
  return Array.from(variants).filter(Boolean);
}

/**
 * Checks whether a listing's `make` matches a filter `make` (bilingual + slug + alias aware).
 */
export function matchesVehicleMake(listingMake, filterMake) {
  const rawFilter = String(filterMake ?? '').trim();
  if (!rawFilter || rawFilter.toLowerCase() === 'all') return true;
  const rawListing = String(listingMake ?? '').trim();
  if (!rawListing) return false;

  const normListing = normalizeVehicleSearchText(rawListing);
  const normFilter = normalizeVehicleSearchText(rawFilter);
  if (normListing === normFilter) return true;

  const listingCanon = resolveCanonicalMake(rawListing);
  const filterCanon = resolveCanonicalMake(rawFilter);
  if (listingCanon && filterCanon) {
    return listingCanon.slug === filterCanon.slug;
  }
  return false;
}

/**
 * Checks whether a listing's `model` matches a filter `model` (with backward compatibility for legacy generic model rows).
 */
export function matchesVehicleModel(listingMake, listingModel, filterMake, filterModel) {
  const rawFilter = String(filterModel ?? '').trim();
  if (!rawFilter || rawFilter.toLowerCase() === 'all') return true;
  const rawListing = String(listingModel ?? '').trim();
  if (!rawListing) return false;

  const normListing = normalizeVehicleSearchText(rawListing);
  const normFilter = normalizeVehicleSearchText(rawFilter);
  if (normListing === normFilter) return true;

  const listingResolved = resolveCanonicalModel(listingMake || filterMake, rawListing);
  const filterResolved = resolveCanonicalModel(filterMake || listingMake, rawFilter);

  if (listingResolved && filterResolved) {
    // Same exact catalog model
    if (!listingResolved.isLegacyFamily && !filterResolved.isLegacyFamily) {
      return listingResolved.make.slug === filterResolved.make.slug &&
        listingResolved.model.slug === filterResolved.model.slug;
    }
    // Both resolved to same legacy family
    if (listingResolved.isLegacyFamily && filterResolved.isLegacyFamily) {
      return listingResolved.family.familyKey === filterResolved.family.familyKey;
    }
    // Listing is legacy generic (e.g. `corolla`) and filter is specific generation (`corolla_e170`)
    if (listingResolved.isLegacyFamily && !filterResolved.isLegacyFamily) {
      const filterFamily = MODEL_SLUG_TO_FAMILY.get(`${filterResolved.make.slug}:${filterResolved.model.slug}`);
      return Boolean(filterFamily && filterFamily.familyKey === listingResolved.family.familyKey);
    }
    // Filter is legacy generic (`corolla`) and listing is specific generation (`corolla_e170`)
    if (!listingResolved.isLegacyFamily && filterResolved.isLegacyFamily) {
      const listingFamily = MODEL_SLUG_TO_FAMILY.get(`${listingResolved.make.slug}:${listingResolved.model.slug}`);
      return Boolean(listingFamily && listingFamily.familyKey === filterResolved.family.familyKey);
    }
  }

  return false;
}

/**
 * Returns a deterministic O(1) bucket key for indexing listings by (make, model/family).
 * Listings in the same legacy family (e.g. `corolla` and `corolla_e170`) share a bucket key
 * so pre-indexed lookups remain O(1) while preserving generation & bilingual matching.
 */
export function getVehicleBucketKey(makeInput, modelInput) {
  const make = resolveCanonicalMake(makeInput);
  const makeKey = make ? make.slug : normalizeVehicleSearchText(makeInput);
  const resolved = resolveCanonicalModel(make ? make.slug : makeInput, modelInput);
  if (resolved) {
    if (resolved.isLegacyFamily && resolved.family) {
      return `${resolved.make.slug}::family:${resolved.family.familyKey}`;
    }
    if (resolved.model) {
      const family = MODEL_SLUG_TO_FAMILY.get(`${resolved.make.slug}:${resolved.model.slug}`);
      if (family) {
        return `${resolved.make.slug}::family:${family.familyKey}`;
      }
      return `${resolved.make.slug}::model:${resolved.model.slug}`;
    }
  }
  return `${makeKey}::raw:${normalizeVehicleSearchText(modelInput)}`;
}

/**
 * Scores a search match against primary, secondary, and slug fields. Higher = better match. Returns 0 if no match.
 */
function scoreEntryMatch(entry, normQuery, queryTokens) {
  if (!normQuery) return 1;
  const fields = [entry.normAr, entry.normEn, entry.normSlug];
  for (const field of fields) {
    if (field === normQuery) return 120;
  }
  for (const field of fields) {
    if (field.startsWith(normQuery)) return 95;
  }
  for (const field of fields) {
    if (field.includes(` ${normQuery}`)) return 80;
  }
  for (const field of fields) {
    if (field.includes(normQuery)) return 65;
  }
  // Multi-token match across combined en + ar + slug
  const combined = `${entry.normAr} ${entry.normEn} ${entry.normSlug}`;
  if (queryTokens.length > 1 && queryTokens.every(token => combined.includes(token))) {
    return 50;
  }
  return 0;
}

/**
 * Searches makes across `en`, `ar`, and `slug` simultaneously (normalized Arabic & Latin).
 * When query is empty, returns `{ popular: Make[], others: Make[], isFiltered: false }`.
 * When query is non-empty, returns `{ results: Make[], isFiltered: true }`.
 */
export function searchMakes(rawQuery = '', lang) {
  const activeLang = getActiveLanguage(lang);
  const normQuery = normalizeVehicleSearchText(rawQuery);
  if (!normQuery) {
    return {
      isFiltered: false,
      popular: getPopularMakes(),
      others: getOtherMakes(activeLang),
      results: []
    };
  }

  const queryTokens = normQuery.split(' ').filter(Boolean);
  const popularRank = new Map(POPULAR_MAKE_SLUGS.map((slug, idx) => [slug, POPULAR_MAKE_SLUGS.length - idx]));

  // Also check if query directly hits an extra alias (e.g. "vw", "فولكس", "شفروليه")
  const aliasTargetSlug = EXTRA_MAKE_ALIASES[normQuery] || null;

  const scored = [];
  for (const make of getAllMakes()) {
    let score = scoreEntryMatch(make, normQuery, queryTokens);
    if (aliasTargetSlug && make.slug === aliasTargetSlug) {
      score = Math.max(score, 115);
    } else if (score === 0) {
      // Check partial match on extra aliases belonging to this make
      for (const [alias, target] of Object.entries(EXTRA_MAKE_ALIASES)) {
        if (target !== make.slug) continue;
        const normAlias = normalizeVehicleSearchText(alias);
        if (normAlias.includes(normQuery)) {
          score = Math.max(score, normAlias.startsWith(normQuery) ? 85 : 60);
        }
      }
    }
    if (score > 0) {
      scored.push({
        make,
        score: score + (popularRank.get(make.slug) || 0) * 0.5
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aLabel = activeLang === 'en' ? a.make.en : a.make.ar;
    const bLabel = activeLang === 'en' ? b.make.en : b.make.ar;
    return aLabel.localeCompare(bLabel, activeLang === 'en' ? 'en' : 'ar');
  });

  return {
    isFiltered: true,
    popular: [],
    others: [],
    results: scored.map(item => item.make)
  };
}

/**
 * Searches models across `en`, `ar`, and `slug` simultaneously.
 * - If `makeSlug` is provided, scopes strictly to that brand's models.
 * - If `makeSlug` is empty (Model-First Auto-Fill), searches across ALL models in the catalog
 *   and returns `{ model, make }` items so the UI can show the parent Make badge and auto-fill Make!
 */
export function searchModels(rawQuery = '', makeSlug = '', lang, { limit = 60 } = {}) {
  const activeLang = getActiveLanguage(lang);
  const normQuery = normalizeVehicleSearchText(rawQuery);
  const canonicalMake = resolveCanonicalMake(makeSlug);
  const popularRank = new Map(POPULAR_MAKE_SLUGS.map((slug, idx) => [slug, POPULAR_MAKE_SLUGS.length - idx]));

  if (canonicalMake) {
    const models = MODELS_BY_MAKE.get(canonicalMake.slug) || [];
    if (!normQuery) {
      return {
        isCrossBrand: false,
        make: canonicalMake,
        results: models.map(model => ({ make: canonicalMake, model }))
      };
    }
    const queryTokens = normQuery.split(' ').filter(Boolean);
    const scored = [];
    for (const model of models) {
      const score = scoreEntryMatch(model, normQuery, queryTokens);
      if (score > 0) {
        scored.push({ make: canonicalMake, model, score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return {
      isCrossBrand: false,
      make: canonicalMake,
      results: scored.map(({ make, model }) => ({ make, model }))
    };
  }

  // Model-First Cross-Brand Search (no make selected yet)
  if (!normQuery) {
    // Show top models from Egypt's top 12 popular brands first for immediate browsing
    const featured = [];
    for (const slug of POPULAR_MAKE_SLUGS) {
      const make = MAKES_BY_SLUG.get(slug);
      if (!make) continue;
      for (const model of make.models.slice(0, 4)) {
        featured.push({ make, model });
      }
    }
    return {
      isCrossBrand: true,
      make: null,
      results: featured.slice(0, limit)
    };
  }

  const queryTokens = normQuery.split(' ').filter(Boolean);
  const scored = [];
  for (const item of ALL_MODELS_FLAT) {
    const { make, model } = item;
    let score = scoreEntryMatch(model, normQuery, queryTokens);
    // Also support typing "toyota corolla" or "نيسان صني" inside the Model box!
    if (score === 0 && queryTokens.length > 1) {
      const combined = `${make.normAr} ${make.normEn} ${make.normSlug} ${model.normAr} ${model.normEn} ${model.normSlug}`;
      if (queryTokens.every(t => combined.includes(t))) {
        score = 55;
      }
    }
    if (score > 0) {
      scored.push({
        make,
        model,
        score: score + (popularRank.get(make.slug) || 0) * 0.75
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aLabel = activeLang === 'en' ? a.model.en : a.model.ar;
    const bLabel = activeLang === 'en' ? b.model.en : b.model.ar;
    return aLabel.localeCompare(bLabel, activeLang === 'en' ? 'en' : 'ar');
  });

  return {
    isCrossBrand: true,
    make: null,
    results: scored.slice(0, limit).map(({ make, model }) => ({ make, model }))
  };
}

/**
 * Helper to detect if a Make/Model/Year search filter has a valid selected vehicle.
 */
export function hasSelectedVehicle({ make = '', model = '' } = {}) {
  const m = String(make ?? '').trim().toLowerCase();
  const md = String(model ?? '').trim().toLowerCase();
  return (Boolean(m) && m !== 'all') || (Boolean(md) && md !== 'all');
}
