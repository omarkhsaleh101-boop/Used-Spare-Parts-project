// Centralized Egyptian Automotive Engine Displacement (CC) Catalog, Normalizer & Smart Fitment Engine
// Shared across browser ESM pages and Node.js Express server / tests.

export const ENGINE_CC_OPTIONS = Object.freeze([
  { code: 'all', ar: 'جميع المحركات', en: 'All Engines', shortAr: 'جميع المحركات', shortEn: 'All Engines' },
  { code: '800', ar: '800 CC', en: '800 CC', shortAr: '800 CC', shortEn: '800 CC' },
  { code: '1000', ar: '1000 CC', en: '1000 CC', shortAr: '1000 CC', shortEn: '1000 CC' },
  { code: '1000T', ar: '1000 CC تيربو', en: '1000 CC Turbo', shortAr: '1000T', shortEn: '1000T' },
  { code: '1200', ar: '1200 CC', en: '1200 CC', shortAr: '1200 CC', shortEn: '1200 CC' },
  { code: '1200T', ar: '1200 CC تيربو', en: '1200 CC Turbo', shortAr: '1200T', shortEn: '1200T' },
  { code: '1300', ar: '1300 CC', en: '1300 CC', shortAr: '1300 CC', shortEn: '1300 CC' },
  { code: '1300T', ar: '1300 CC تيربو', en: '1300 CC Turbo', shortAr: '1300T', shortEn: '1300T' },
  { code: '1400', ar: '1400 CC', en: '1400 CC', shortAr: '1400 CC', shortEn: '1400 CC' },
  { code: '1400T', ar: '1400 CC تيربو', en: '1400 CC Turbo', shortAr: '1400T', shortEn: '1400T' },
  { code: '1500', ar: '1500 CC', en: '1500 CC', shortAr: '1500 CC', shortEn: '1500 CC' },
  { code: '1500T', ar: '1500 CC تيربو', en: '1500 CC Turbo', shortAr: '1500T', shortEn: '1500T' },
  { code: '1600', ar: '1600 CC', en: '1600 CC', shortAr: '1600 CC', shortEn: '1600 CC' },
  { code: '1600T', ar: '1600 CC تيربو', en: '1600 CC Turbo', shortAr: '1600T', shortEn: '1600T' },
  { code: '1800', ar: '1800 CC', en: '1800 CC', shortAr: '1800 CC', shortEn: '1800 CC' },
  { code: '1800T', ar: '1800 CC تيربو', en: '1800 CC Turbo', shortAr: '1800T', shortEn: '1800T' },
  { code: '2000', ar: '2000 CC', en: '2000 CC', shortAr: '2000 CC', shortEn: '2000 CC' },
  { code: '2000T', ar: '2000 CC تيربو', en: '2000 CC Turbo', shortAr: '2000T', shortEn: '2000T' },
  { code: '2200', ar: '2200 CC', en: '2200 CC', shortAr: '2200 CC', shortEn: '2200 CC' },
  { code: '2400', ar: '2400 CC', en: '2400 CC', shortAr: '2400 CC', shortEn: '2400 CC' },
  { code: '2500', ar: '2500 CC', en: '2500 CC', shortAr: '2500 CC', shortEn: '2500 CC' },
  { code: '2700', ar: '2700 CC', en: '2700 CC', shortAr: '2700 CC', shortEn: '2700 CC' },
  { code: '2800', ar: '2800 CC', en: '2800 CC', shortAr: '2800 CC', shortEn: '2800 CC' },
  { code: '3000+', ar: '3000+ CC', en: '3000+ CC', shortAr: '3000+ CC', shortEn: '3000+ CC' },
  { code: 'hybrid', ar: 'هايبرد (Hybrid)', en: 'Hybrid', shortAr: 'هايبرد', shortEn: 'Hybrid' },
  { code: 'ev', ar: 'كهرباء (Electric)', en: 'Electric (EV)', shortAr: 'كهرباء EV', shortEn: 'EV' }
]);

export const ENGINE_CC_MAP = new Map(ENGINE_CC_OPTIONS.map(opt => [opt.code, opt]));
export const VALID_ENGINE_CC_CODES = new Set(ENGINE_CC_OPTIONS.map(opt => opt.code));
export const ENGINE_CC_SHOW_ALL_SENTINEL = '__show_all_cc__';

const SPECIFIC_CC_NUMERIC_STEPS = [800, 1000, 1200, 1300, 1400, 1500, 1600, 1800, 2000, 2200, 2400, 2500, 2700, 2800];
const TURBO_CAPABLE_CC_STEPS = new Set([1000, 1200, 1300, 1400, 1500, 1600, 1800, 2000]);

// Categories whose parts are generally engine-displacement agnostic (default to 'all' on seller forms)
export const ENGINE_CC_AGNOSTIC_CATEGORIES = new Set([
  'body_exterior',
  'lights_mirrors',
  'interior_cabin',
  'صاج وأجزاء خارجية',
  'فوانيس ومرايات',
  'صالون وداخلية',
  'البودي والصاج',
  'الكشافات والفوانيس',
  'المقصورة والصالون'
]);

// Mechanical / powertrain categories where specifying exact CC strongly helps fitment accuracy
export const ENGINE_CC_RECOMMENDED_CATEGORIES = new Set([
  'engine_transmission_drivetrain',
  'cooling_system',
  'fuel_filters',
  'ac_heating',
  'electrical_ecu',
  'محرك وفتيس ونقل حركة',
  'دورة مياه وتبريد',
  'دورة وقود وفلاتر',
  'تكييف',
  'كهرباء وكنترولات',
  'المحرك ومكوناته',
  'ناقل الحركة والفتيس',
  'التبريد والتكييف',
  'الكهرباء والحساسات',
  'دورة الوقود والشكمان'
]);

export function isEngineCCDefaultAllCategory(category) {
  return ENGINE_CC_AGNOSTIC_CATEGORIES.has(String(category || '').trim());
}

export function isEngineCCRecommendedCategory(category) {
  return ENGINE_CC_RECOMMENDED_CATEGORIES.has(String(category || '').trim());
}

function toAsciiDigits(input) {
  return String(input ?? '')
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0))
    .replace(/\u066B/g, '.');
}

function snapNumericCCToCanonical(ccValue, isTurbo) {
  if (!Number.isFinite(ccValue) || ccValue < 600 || ccValue > 9000) return null;
  if (ccValue >= 2950) return '3000+';

  let closest = SPECIFIC_CC_NUMERIC_STEPS[0];
  let bestDiff = Math.abs(ccValue - closest);
  for (const step of SPECIFIC_CC_NUMERIC_STEPS) {
    const diff = Math.abs(ccValue - step);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = step;
    }
  }
  if (bestDiff > 220) return null;

  if (isTurbo && TURBO_CAPABLE_CC_STEPS.has(closest)) {
    return `${closest}T`;
  }
  return String(closest);
}

/**
 * Normalizes any Egyptian user input, spreadsheet cell, Arabic numeral, liter notation, or shorthand
 * into an exact canonical engine displacement code from ENGINE_CC_OPTIONS (or null if empty/invalid).
 */
export function normalizeEngineCC(raw) {
  if (raw === null || raw === undefined) return null;
  const trimmed = toAsciiDigits(String(raw)).trim();
  if (!trimmed) return null;

  // Exact match shortcut (case-insensitive for 'T' / 'all' / 'ev' / 'hybrid')
  if (VALID_ENGINE_CC_CODES.has(trimmed)) return trimmed;
  const upperExact = trimmed.toUpperCase();
  if (VALID_ENGINE_CC_CODES.has(upperExact)) return upperExact;
  const lower = trimmed.toLowerCase();
  if (VALID_ENGINE_CC_CODES.has(lower)) return lower;

  // All engines shorthand
  if (
    /^(all|any|universal|all\s*engines?|الكل|كل\s*المحركات|جميع\s*المحركات|كل\s*السعات|جميع\s*السعات|عام)$/i.test(lower)
  ) {
    return 'all';
  }

  // Electric / EV shorthand
  if (
    /(\bev\b|\bbev\b|\belectric\b|كهرباء|كهربا|كهربائي|كهربائى|كهربائيه|كهربائية)/i.test(lower) &&
    !/\bhybrid\b|هايبرد|هجين/i.test(lower)
  ) {
    return 'ev';
  }

  // Hybrid shorthand
  if (/(\bhybrid\b|\bhev\b|\bphev\b|\be-?power\b|\bdm-?i\b|\bem-?i\b|هايبرد|هايبريد|هجين)/i.test(lower)) {
    return 'hybrid';
  }

  // Detect turbo / forced-induction indicators used in the Egyptian market
  const hasTurbo =
    /(تيربو|تربو|توربو|\bturbo\b|\btsi\b|\btfsi\b|\bt-?gdi\b|\becoboost\b|\btce\b|\bpuretech\b|\bthp\b|\bvtec\s*turbo\b)/i.test(lower) ||
    /(?:\d(?:\.\d)?|\d{3,4})\s*t(?:\b|[\s/)-])/i.test(lower);

  // Explicit 3000+ or >= 3.0L
  if (/3000\s*\+/i.test(lower) || /\b3\.0\s*\+/i.test(lower)) {
    return '3000+';
  }

  // Liter decimal notation (e.g. "1.6", "1.6L", "1.5T", "1.5 تيربو", "1.4 TSI", "2.7L", "0.8L", "3.5L")
  const literMatch = lower.match(/(?:^|[\s(/\-:,])([0-6][.,][0-9])(?:\s*(?:l|liter|litre|لتر|t|turbo|tsi|tfsi|tgdi|t-gdi|tce|thp|تيربو|تربو|توربو))?(?:$|[\s)/\-:,]|cc|سي)/i);
  if (literMatch) {
    const liters = parseFloat(literMatch[1].replace(',', '.'));
    if (Number.isFinite(liters) && liters >= 0.7 && liters <= 7.0) {
      const cc = Math.round(liters * 1000);
      return snapNumericCCToCanonical(cc, hasTurbo);
    }
  }

  // Integer liter notation with explicit L/لتر (e.g. "2L", "2 لتر", "3L")
  const intLiterMatch = lower.match(/(?:^|[\s(/\-:,])([1-6])\s*(?:l\b|liter|litre|لتر)/i);
  if (intLiterMatch) {
    const cc = Number(intLiterMatch[1]) * 1000;
    return snapNumericCCToCanonical(cc, hasTurbo);
  }

  // Raw CC integer (e.g. "1600", "1600cc", "1600 CC", "1500 تيربو", "1600 سي سي", "1598")
  const ccMatch = lower.match(/(?:^|[\s(/\-:,])(\d{3,4})(?:\s*\+)?(?:\s*(?:cc|c\.c\.?|سي\s*سي|سيسي|t|turbo|tsi|tfsi|تيربو|تربو|توربو))?(?:$|[\s)/\-:,])/i);
  if (ccMatch) {
    const cc = Number(ccMatch[1]);
    return snapNumericCCToCanonical(cc, hasTurbo);
  }

  return null;
}

export function formatEngineCCLabel(code, lang = 'ar', options = {}) {
  const normalized = normalizeEngineCC(code);
  if (!normalized) return '';
  const entry = ENGINE_CC_MAP.get(normalized);
  if (!entry) return '';
  const compact = Boolean(options?.compact);
  if (lang === 'en') return compact ? entry.shortEn : entry.en;
  return compact ? entry.shortAr : entry.ar;
}

/**
 * Smart Fitment Filter Rule:
 * - No filter or filter === 'all' => matches everything.
 * - Specific filter (e.g. '1600'):
 *     INCLUDE items where item.engine_cc === '1600' OR 'all' OR null/empty (100% backward compatible).
 *     EXCLUDE items tagged with a DIFFERENT specific displacement (e.g. '1300', '1600T', '2000').
 */
export function matchesEngineCCFilter(itemCC, filterCC) {
  const normalizedFilter = normalizeEngineCC(filterCC);
  if (!normalizedFilter || normalizedFilter === 'all') return true;

  const normalizedItem = normalizeEngineCC(itemCC);
  if (!normalizedItem || normalizedItem === 'all') return true;

  return normalizedItem === normalizedFilter;
}

/**
 * Sort priority rank when filtering by a specific engine_cc:
 * - 0 = exact engine_cc match (ranked FIRST)
 * - 1 = 'all' or null/empty (compatible fallback)
 * - 2 = non-matching specific CC
 */
export function getEngineCCMatchRank(itemCC, filterCC) {
  const normalizedFilter = normalizeEngineCC(filterCC);
  if (!normalizedFilter || normalizedFilter === 'all') return 0;

  const normalizedItem = normalizeEngineCC(itemCC);
  if (normalizedItem === normalizedFilter) return 0;
  if (!normalizedItem || normalizedItem === 'all') return 1;
  return 2;
}

/**
 * Extracts an engine displacement filter from free-text buyer queries such as:
 * "موتور لانسر 1600", "رادياتير 1.5 تيربو", "فتيس ١٣٠٠", "شورت بلوك 1400T", "كمبروسر هايبرد".
 * Carefully avoids confusing 4-digit car model years (1980-2029) or model numbers (e.g. 2008, 3008, 5008, 301).
 */
export function extractEngineCCFromQuery(rawQuery) {
  const normalizedText = toAsciiDigits(String(rawQuery || '')).trim();
  if (!normalizedText) return { engineCC: null, matchedToken: '' };

  const patterns = [
    // Liter with turbo or liter unit (e.g. "1.5 تيربو", "1.4 TSI", "1.6L", "2.7 لتر", "1.5T")
    /(?:^|\s)([0-6][.,][0-9]\s*(?:t(?:si|fsi|gdi|-gdi|ce|hp|urbo)?|l(?:iter|itre)?|لتر|تيربو|تربو|توربو))(?=$|\s|[,/()\-])/i,
    // Bare liter decimal like "1.6" or "1.5"
    /(?:^|\s)([0-6][.,][0-9])(?=$|\s|[,/()\-])/i,
    // Explicit CC with unit or turbo (including 2000 CC / 2000T / 3000+ CC)
    /(?:^|\s)(\d{3,4}\+?\s*(?:cc|c\.c\.?|سي\s*سي|سيسي|t\b|turbo|tsi|tfsi|تيربو|تربو|توربو))(?=$|\s|[,/()\-])/i,
    // Explicit bare non-year Egyptian CC integers (800, 1000, 1200, 1300, 1400, 1500, 1600, 1800, 2200, 2400, 2500, 2700, 2800, 3000+)
    /(?:^|\s)(800|1000|1200|1300|1400|1500|1600|1800|2200|2400|2500|2700|2800|3000\+)(?=$|\s|[,/()\-])/i,
    // Hybrid / EV explicit keywords
    /(?:^|\s)(هايبرد|هايبريد|هجين|\bhybrid\b|كهرباء|كهربائي|\bev\b|\belectric\b)(?=$|\s|[,/()\-])/i
  ];

  for (const regex of patterns) {
    const match = normalizedText.match(regex);
    if (!match) continue;
    const token = match[1].trim();
    const cc = normalizeEngineCC(token);
    if (cc && cc !== 'all') {
      return { engineCC: cc, matchedToken: token };
    }
  }

  return { engineCC: null, matchedToken: '' };
}

// ============================================================================
// Complete Egyptian Market Make -> Model -> Canonical CC Mapping (All 61 Makes / 573 Models)
// ============================================================================

const MODEL_ENGINE_CC_MAP = Object.freeze({
  // 1. Nissan
  nissan: {
    sunny_n16: ['1600'],
    sunny_n17: ['1500'],
    sunny: ['1500', '1600'],
    sentra: ['1600'],
    qashqai: ['1200T', '1300T', '1600'],
    juke: ['1000T', '1600'],
    tiida: ['1600'],
    x_trail: ['1500T', 'hybrid', '2500'],
    kicks: ['1600'],
    magnite: ['1000T'],
    patrol: ['3000+'],
    bluebird: ['1600', '2000'],
    livina: ['1600'],
    pickup_np300: ['2400', '2500']
  },

  // 2. Hyundai
  hyundai: {
    elantra_hd: ['1600', '2000'],
    elantra_md: ['1600', '2000'],
    elantra_ad: ['1600', '2000'],
    elantra_cn7: ['1600', '2000'],
    elantra_xd: ['1600', '2000'],
    elantra: ['1600', '2000'],
    accent_rb: ['1600'],
    accent_hci: ['1600'],
    accent_old: ['1300', '1500', '1600'],
    accent: ['1500', '1600'],
    verna: ['1500', '1600'],
    matrix: ['1600'],
    getz: ['1400', '1600'],
    tucson_tl: ['1600', '1600T'],
    tucson_nx4: ['1600', '1600T'],
    tucson: ['1600', '1600T'],
    ix35: ['1600', '2000'],
    i10: ['1200'],
    grand_i10: ['1200'],
    i20: ['1400'],
    i30: ['1600'],
    bayon: ['1400'],
    venue: ['1500', '1600'],
    creta: ['1500', '1600'],
    sonata: ['1600T', '2000', '2400', '2500'],
    santa_fe: ['1600T', 'hybrid', '2500'],
    excel: ['1300', '1500'],
    avante: ['1600'],
    ioniq_5: ['ev'],
    ioniq_6: ['ev']
  },

  // 3. Toyota
  toyota: {
    corolla_e120: ['1300', '1600', '1800'],
    corolla_e150: ['1300', '1600', '1800'],
    corolla_e170: ['1300', '1600', '1800'],
    corolla_e210: ['1600', '1800', 'hybrid'],
    corolla_classic: ['1300', '1600'],
    corolla: ['1300', '1600', '1800', 'hybrid'],
    corolla_cross: ['1800', 'hybrid'],
    yaris: ['1300', '1500'],
    belta: ['1500'],
    echo: ['1300', '1500'],
    rumion: ['1500'],
    camry: ['2500', 'hybrid'],
    fortuner: ['2700', '3000+'],
    rav4: ['2000', '2500', 'hybrid'],
    c_hr: ['1200T', 'hybrid'],
    urban_cruiser: ['1500'],
    rush: ['1500'],
    land_cruiser: ['3000+'],
    prado: ['2400', '2700', '2800'],
    hilux: ['2400', '2700', '2800'],
    hiace: ['2500', '2700', '2800'],
    avanza: ['1500'],
    auris: ['1600'],
    tercel: ['1300', '1500'],
    starlet: ['1300'],
    sequoia: ['3000+']
  },

  // 4. Kia
  kia: {
    cerato_old: ['1600', '2000'],
    cerato_td: ['1600', '2000'],
    cerato_yd: ['1600', '2000'],
    grand_cerato: ['1600', '2000'],
    cerato: ['1600', '2000'],
    sportage: ['1600', '1600T'],
    picanto: ['1200'],
    rio: ['1400', '1600'],
    carens: ['1600'],
    soul: ['1600'],
    pegas: ['1400'],
    xceed: ['1500T'],
    ceed: ['1400T', '1500T', '1600'],
    seltos: ['1500', '1500T', '1600'],
    sorento: ['1600T', 'hybrid', '2500'],
    k4: ['1600', '2000'],
    k5_optima: ['1600T', '2000', '2500'],
    carnival: ['3000+'],
    pride: ['1300'],
    sephia: ['1500', '1600'],
    shuma: ['1500', '1600'],
    spectra: ['1600'],
    ev3: ['ev'],
    ev5: ['ev'],
    ev6: ['ev']
  },

  // 5. Mitsubishi
  mitsubishi: {
    lancer_crystala: ['1300', '1600'],
    lancer_boma: ['1300', '1600', '2000'],
    lancer_shark: ['1600', '2000'],
    lancer_classic: ['1300', '1500', '1600'],
    lancer: ['1300', '1600', '2000'],
    eclipse_cross: ['1500T'],
    xpander: ['1500'],
    attrage: ['1200'],
    mirage: ['1200'],
    outlander: ['1500T', '2000', '2400'],
    outlander_sport: ['1500', '2000'],
    destinator: ['1500T'],
    pajero: ['3000+'],
    asx: ['1600', '2000'],
    galant: ['2000', '2400'],
    l200: ['2400', '2500']
  },

  // 6. Chevrolet
  chevrolet: {
    optra_old: ['1600'],
    optra_new: ['1500'],
    optra: ['1500', '1600'],
    aveo: ['1500'],
    lanos: ['1500'],
    cruze: ['1600'],
    captiva: ['1500T'],
    malibu: ['1500T', '2000T'],
    groove: ['1500'],
    spark: ['1000', '1200'],
    sonic: ['1600'],
    equinox: ['1500T'],
    n300: ['1200'],
    dabbaba_t_series: ['2500'],
    d_max: ['2500']
  },

  // 7. Daewoo
  daewoo: {
    lanos: ['1500'],
    nubira_1: ['1600'],
    nubira_2: ['1600'],
    nubira: ['1600'],
    juliet: ['1600'],
    leganza: ['2000'],
    matiz: ['800'],
    espero: ['1500', '2000'],
    cielo: ['1500'],
    racer: ['1500'],
    gentra: ['1500']
  },

  // 8. Suzuki
  suzuki: {
    swift: ['1200'],
    dzire: ['1200'],
    alto: ['800'],
    maruti: ['800'],
    s_presso: ['1000'],
    baleno: ['1200', '1500'],
    ciaz: ['1500'],
    ertiga: ['1500'],
    fronx: ['1500'],
    vitara: ['1500', '1600', '1400T'],
    jimny: ['1500'],
    celerio: ['1000'],
    sx4: ['1600'],
    van: ['1000', '1200']
  },

  // 9. Chery
  chery: {
    arrizo_5: ['1500'],
    arrizo_6: ['1500T', '1600T'],
    tiggo_3: ['1600'],
    tiggo_4_pro: ['1500', '1500T'],
    tiggo_7: ['1500T'],
    tiggo_7_pro: ['1500T'],
    tiggo_8: ['1500T'],
    tiggo_8_pro: ['1600T'],
    envy: ['1500']
  },

  // 10. MG
  mg: {
    mg_5: ['1500'],
    mg_6: ['1500T'],
    mg_zs: ['1500'],
    mg_rx5: ['1500T'],
    mg_hs: ['1500T'],
    mg_one: ['1500T'],
    mg_4: ['ev'],
    mg_gt: ['1500', '1500T'],
    mg_3: ['1500', 'hybrid'],
    mg_7: ['1500T', '2000T'],
    mg_g50_plus: ['1500T']
  },

  // 11. Renault
  renault: {
    logan: ['1600'],
    sandero: ['1600'],
    stepway: ['1600'],
    megane: ['1300T', '1600'],
    fluence: ['1600'],
    duster: ['1300T', '1600'],
    kadjar: ['1200T', '1300T'],
    austral: ['1300T'],
    taliant: ['1000T'],
    kardian: ['1000T'],
    captur: ['1200T'],
    clio: ['1200', '1400', '1600'],
    symbol: ['1600'],
    scenic: ['1600'],
    lodgy: ['1600'],
    dokker: ['1600'],
    koleos: ['2500'],
    kangoo: ['1500', '1600']
  },

  // 12. Peugeot
  peugeot: {
    '301': ['1600'],
    '2008': ['1200T'],
    '3008': ['1600T'],
    '5008': ['1600T'],
    '508': ['1600T'],
    '408': ['1600T'],
    '308': ['1600', '1600T'],
    '307': ['1600'],
    '208': ['1200T', '1600'],
    '207': ['1400', '1600'],
    '206': ['1400', '1600'],
    '405': ['1600', '2000'],
    '406': ['1800', '2000'],
    '407': ['1800', '2000'],
    '504': ['1600', '2000'],
    '505': ['2000'],
    partner: ['1600'],
    rifter: ['1200T', '1600']
  },

  // 13. Fiat
  fiat: {
    tipo: ['1400', '1600'],
    punto: ['1400'],
    linea: ['1400'],
    '500': ['1200', '1400'],
    '500x': ['1400', '1400T'],
    '128': ['1300'],
    '127': ['1000'],
    '131': ['1300', '1600'],
    '132': ['1600', '2000'],
    shahin: ['1400', '1600'],
    dogan: ['1600'],
    siena: ['1400', '1600'],
    petra: ['1600'],
    albea: ['1400'],
    uno: ['1000', '1400'],
    tempra: ['1600'],
    regata: ['1500', '1600'],
    bravo: ['1400T', '1600'],
    doblo: ['1400', '1600'],
    fiorino: ['1400'],
    ducato: ['2200', '2400']
  },

  // 14. Opel
  opel: {
    astra: ['1400T', '1600'],
    corsa: ['1200T', '1400'],
    insignia: ['1500T', '1600T'],
    crossland: ['1200T'],
    grandland: ['1600T'],
    mokka: ['1200T'],
    vectra: ['1600', '2000'],
    meriva: ['1400T', '1600'],
    cascada: ['1600T'],
    adam: ['1400'],
    zafira: ['1600', '1800']
  },

  // 15. Skoda
  skoda: {
    octavia_a4: ['1600', '1800T'],
    octavia_a5: ['1600'],
    octavia_fantasia: ['1600'],
    octavia_a7: ['1400T', '1600'],
    octavia_a8: ['1400T', '2000T'],
    octavia: ['1400T', '1600', '2000T'],
    kodiaq: ['1400T', '2000T'],
    karoq: ['1400T'],
    kamiq: ['1600'],
    kushaq: ['1000T'],
    superb: ['1400T', '2000T'],
    rapid: ['1600'],
    fabia: ['1000T', '1200', '1400', '1600'],
    scala: ['1600'],
    felicia: ['1300'],
    yeti: ['1200T', '1400T', '1600']
  },

  // 16. Volkswagen
  volkswagen: {
    passat: ['1400T', '1600', '1800T', '2000T'],
    jetta: ['1400T', '1600'],
    golf: ['1400T', '1600', '2000T'],
    tiguan: ['1400T', '2000T'],
    t_roc: ['1400T'],
    touareg: ['2000T', '3000+'],
    polo: ['1000T', '1400', '1600'],
    bora: ['1600'],
    pointer: ['1600'],
    suran: ['1600'],
    caddy: ['1600'],
    beetle: ['1400T', '1600'],
    cc: ['1400T', '1800T', '2000T'],
    id3: ['ev'],
    id4: ['ev'],
    id6: ['ev'],
    id_unyx: ['ev']
  },

  // 17. Mercedes-Benz
  mercedes_benz: {
    c180: ['1500T', '1600T', '1800T'],
    c200: ['1500T', '2000T'],
    c250_c300: ['2000T'],
    e180: ['1600T'],
    e200: ['2000T'],
    e240_e250_e300: ['2000T', '2500', '3000+'],
    a180_a200: ['1300T', '1600T'],
    b180_b200: ['1300T', '1600T'],
    cla: ['1300T', '1600T'],
    gla: ['1300T', '1600T'],
    glb: ['1300T'],
    glc: ['2000T', 'hybrid'],
    gle: ['2000T', '3000+', 'hybrid'],
    s_class: ['3000+', 'hybrid'],
    g_class: ['3000+'],
    eq_series: ['ev'],
    classic_w123_w124: ['2000', '2400']
  },

  // 18. BMW
  bmw: {
    '1_series': ['1500T', '1600T'],
    '2_series': ['1500T', '2000T'],
    '3_series': ['1600T', '2000T'],
    '4_series': ['2000T'],
    '5_series': ['1600T', '2000T', '3000+'],
    '7_series': ['3000+', 'hybrid'],
    x1: ['1500T', '2000T'],
    x2: ['1500T', '2000T'],
    x3: ['2000T', '3000+'],
    x4: ['2000T', '3000+'],
    x5: ['3000+', 'hybrid'],
    x6: ['3000+'],
    x7: ['3000+'],
    i_series: ['ev']
  },

  // 19. Geely
  geely: {
    emgrand_7: ['1500'],
    emgrand_new: ['1500'],
    coolray: ['1500T'],
    gx3_pro: ['1500'],
    okavango: ['1500T', '2000T', 'hybrid'],
    starray: ['1500T'],
    cityray: ['1500T'],
    monjaro: ['2000T'],
    azkarra: ['1500T'],
    x7: ['1300T'],
    pandino: ['1300', '1500'],
    geometry_c: ['ev'],
    ex2: ['ev'],
    ex5: ['ev', 'hybrid']
  },

  // 20. BYD
  byd: {
    f3: ['1500'],
    l3: ['1500'],
    s5: ['1500T'],
    f0: ['1000'],
    song_plus: ['hybrid', 'ev'],
    dolphin: ['ev'],
    seagull: ['ev'],
    atto_3: ['ev'],
    seal: ['ev', 'hybrid'],
    qin_plus: ['hybrid', 'ev'],
    destroyer_05: ['hybrid'],
    han: ['ev', 'hybrid'],
    tang: ['ev', 'hybrid']
  },

  // 21. Jetour
  jetour: {
    x70: ['1500T'],
    x70_plus: ['1500T'],
    x90_plus: ['1600T'],
    x95: ['1600T'],
    dashing: ['1500T', '1600T'],
    t1: ['1500T', '2000T'],
    t2: ['1500T', '2000T']
  },

  // 22. Changan
  changan: {
    alsvin: ['1400', '1500'],
    eado: ['1400T', '1600'],
    cs15: ['1500'],
    cs35_plus: ['1400T'],
    cs55_plus: ['1500T'],
    uni_t: ['1500T'],
    uni_v: ['1500T'],
    uni_k: ['2000T'],
    uni_s: ['1500T'],
    benni: ['1300', '1400']
  },

  // 23. Haval
  haval: {
    jolion: ['1500T'],
    jolion_pro: ['1500T'],
    h6: ['1500T', 'hybrid'],
    h6_gt: ['2000T'],
    dargo: ['2000T']
  },

  // 24. Citroen
  citroen: {
    c_elysee: ['1600'],
    c3: ['1200', '1200T'],
    c3_aircross: ['1200T'],
    c4: ['1200T', '1600'],
    c4x: ['1200T'],
    c5_aircross: ['1600T'],
    xsara: ['1600'],
    berlingo: ['1600']
  },

  // 25. Seat
  seat: {
    ibiza: ['1000T', '1600'],
    leon: ['1400T', '1600', '2000T'],
    arona: ['1000T', '1600'],
    ateca: ['1400T'],
    tarraco: ['1400T'],
    toledo: ['1600'],
    cordoba: ['1400', '1600']
  },

  // 26. Cupra
  cupra: {
    formentor: ['1400T', '1500T', '2000T'],
    leon: ['1400T', '1500T', '2000T'],
    terramar: ['1500T', '2000T'],
    tavascan: ['ev']
  },

  // 27. Audi
  audi: {
    a3: ['1400T'],
    a4: ['1400T', '2000T'],
    a5: ['2000T'],
    a6: ['2000T'],
    q2: ['1400T'],
    q3: ['1400T', '2000T'],
    q5: ['2000T'],
    q7: ['2000T', '3000+'],
    q8: ['3000+'],
    e_tron: ['ev']
  },

  // 28. Ford
  ford: {
    focus: ['1000T', '1500', '1600'],
    fiesta: ['1000T', '1400', '1600'],
    kuga: ['1500T'],
    ecosport: ['1000T', '1500'],
    fusion: ['1500T', '2000T'],
    mondeo: ['1500T', '2000'],
    territory: ['1800T'],
    escort: ['1300', '1600'],
    explorer: ['3000+'],
    mustang: ['2000T', '3000+'],
    ranger: ['2200', '2500', '3000+']
  },

  // 29. Jeep
  jeep: {
    grand_cherokee: ['3000+'],
    cherokee: ['2400', '3000+'],
    wrangler: ['2000T', '3000+'],
    renegade: ['1400T'],
    compass: ['1400T', '2400'],
    liberty: ['3000+']
  },

  // 30. Honda
  honda: {
    civic: ['1500T', '1600'],
    city: ['1500'],
    accord: ['1500T', '2000', '2400'],
    cr_v: ['1500T', '2000'],
    hr_v: ['1500', '1500T', '1600'],
    zr_v: ['1500T'],
    jazz: ['1300', '1500'],
    ens1: ['ev']
  },

  // 31. Mazda
  mazda: {
    mazda_3: ['1500', '1600', '2000'],
    mazda_2: ['1500'],
    mazda_6: ['2000', '2500'],
    cx_3: ['1500', '1600', '2000'],
    cx_30: ['2000'],
    cx_5: ['2000', '2500'],
    '323': ['1300', '1600'],
    '626': ['2000']
  },

  // 32. Subaru
  subaru: {
    xv_crosstrek: ['1600', '2000'],
    impreza: ['1600', '2000'],
    forester: ['2000'],
    legacy: ['2000', '2500']
  },

  // 33. Lada
  lada: {
    granta: ['1600'],
    '2107': ['1500', '1600'],
    '2105': ['1300', '1500'],
    '2110': ['1500', '1600'],
    samara: ['1300', '1500'],
    niva: ['1600', '1800'],
    kalina: ['1600'],
    largus: ['1600']
  },

  // 34. Speranza
  speranza: {
    a516: ['1600'],
    a113: ['1300'],
    a620: ['2000'],
    tiggo: ['1600', '2000'],
    m11: ['1600'],
    m12: ['1600'],
    envy: ['1500']
  },

  // 35. Proton
  proton: {
    saga: ['1300'],
    gen_2: ['1600'],
    persona: ['1600'],
    waja: ['1600'],
    wira: ['1300', '1500', '1600'],
    preve: ['1600', '1600T'],
    exora: ['1600T']
  },

  // 36. Daihatsu
  daihatsu: {
    terios: ['1300', '1500'],
    sirion: ['1300', '1500'],
    charade: ['1000', '1300'],
    mira: ['800', '1000'],
    gran_max: ['1300', '1500'],
    materia: ['1500']
  },

  // 37. JAC
  jac: {
    js2: ['1500'],
    js3: ['1600'],
    js4: ['1500T'],
    js8_pro: ['1500T'],
    j7: ['1500T'],
    s2: ['1500'],
    s3: ['1600'],
    s4: ['1500T'],
    s7: ['1500T']
  },

  // 38. BAIC
  baic: {
    u5_plus: ['1500'],
    x3: ['1500'],
    x55: ['1500T'],
    x7: ['1500T'],
    bj30: ['1500T', 'hybrid'],
    bj40: ['2000T']
  },

  // 39. GAC
  gac: {
    emkoo: ['1500T', 'hybrid'],
    empow: ['1500T'],
    gs3_emzoom: ['1500T'],
    gs4: ['1500T'],
    gs8: ['2000T'],
    aion: ['ev']
  },

  // 40. Soueast
  soueast: {
    dx3: ['1500', '1500T'],
    dx5: ['1500T'],
    dx7_nova: ['1500T'],
    dx8s: ['1500T'],
    a5: ['1500'],
    s06: ['1500T', '1600T'],
    s07: ['1500T', '1600T'],
    s09: ['1600T', '2000T']
  },

  // 41. Dongfeng / Forthing
  dongfeng: {
    aeolus_huge: ['1500T', 'hybrid'],
    aeolus_shine: ['1500', '1500T'],
    mage: ['1500T', 'hybrid'],
    t5_evo: ['1500T'],
    u_tour: ['1500T'],
    box: ['ev'],
    s7_ev: ['ev']
  },

  // 42. Brilliance
  brilliance: {
    v3: ['1500'],
    v5: ['1600'],
    v6: ['1500T'],
    frv: ['1500', '1600'],
    fsv: ['1500', '1600'],
    galena: ['2000'],
    splendor: ['1600', '1800'],
    h530: ['1600']
  },

  // 43. DFSK / Glory
  dfsk: {
    eagle_580: ['1500T'],
    eagle_pro: ['1500T'],
    glory_330s: ['1500'],
    glory_500: ['1500'],
    glory_580: ['1500T'],
    k01s: ['1200']
  },

  // 44. Bestune
  bestune: {
    t33: ['1600'],
    t55: ['1500T'],
    t77_pro: ['1500T'],
    b70: ['1500T', '2000T']
  },

  // 45. Kaiyi
  kaiyi: {
    x3_pro: ['1500', '1500T'],
    x7: ['1600T', '2000T'],
    e5: ['1500T']
  },

  // 46. Jaecoo / Omoda
  jaecoo_omoda: {
    jaecoo_j6: ['ev'],
    jaecoo_j7: ['1600T', 'hybrid'],
    jaecoo_j8: ['2000T'],
    omoda_c5: ['1500T', '1600T', 'ev']
  },

  // 47. Exeed
  exeed: {
    lx: ['1500T', '1600T'],
    txl: ['1600T', '2000T'],
    vx: ['2000T'],
    rx: ['2000T']
  },

  // 48. SsangYong / KGM
  ssangyong_kgm: {
    tivoli: ['1600'],
    torres: ['1500T'],
    korando: ['1500T', '2000'],
    rexton: ['2000T', '2200']
  },

  // 49. Volvo
  volvo: {
    xc40: ['1500T', '2000T', 'ev'],
    xc60: ['2000T', 'hybrid'],
    xc90: ['2000T', 'hybrid'],
    s60: ['1600T', '2000T'],
    s80: ['1600T', '2000T', '2500'],
    s90: ['2000T', 'hybrid'],
    v40: ['1500T', '1600T', '2000T']
  },

  // 50. Land Rover
  land_rover: {
    range_rover: ['3000+', 'hybrid'],
    range_rover_sport: ['3000+', 'hybrid'],
    range_rover_velar: ['2000T', '3000+'],
    range_rover_evoque: ['1500T', '2000T'],
    defender: ['2000T', '3000+'],
    discovery: ['2000T', '3000+']
  },

  // 51. Porsche
  porsche: {
    cayenne: ['3000+', 'hybrid'],
    macan: ['2000T', '3000+', 'ev'],
    panamera: ['3000+', 'hybrid'],
    '911': ['3000+'],
    taycan: ['ev']
  },

  // 52. Alfa Romeo
  alfa_romeo: {
    giulia: ['2000T', '3000+'],
    stelvio: ['2000T', '3000+'],
    tonale: ['1500T', '2000T', 'hybrid'],
    giulietta: ['1400T'],
    mito: ['1400', '1400T']
  },

  // 53. DS Automobiles
  ds: {
    ds3: ['1200T'],
    ds4: ['1600T'],
    ds7: ['1600T']
  },

  // 54. MINI
  mini: {
    cooper: ['1500T', '1600', '2000T', 'ev'],
    countryman: ['1500T', '1600', '2000T'],
    clubman: ['1500T', '2000T']
  },

  // 55. Isuzu
  isuzu: {
    d_max: ['2500', '3000+'],
    mu_x: ['3000+'],
    tfr: ['2500']
  },

  // 56. Dodge / Chrysler
  dodge_chrysler: {
    dart: ['1400T', '2000', '2400'],
    charger: ['3000+'],
    challenger: ['3000+'],
    durango: ['3000+'],
    journey: ['2400', '3000+'],
    neon: ['1600', '2000'],
    '300c': ['3000+'],
    town_country: ['3000+']
  },

  // 57. Zotye
  zotye: {
    t600: ['1500T', '2000T'],
    t500: ['1500T'],
    sr7: ['1500T'],
    z100: ['1000'],
    z300: ['1500', '1600'],
    explosion: ['1300', '1500']
  },

  // 58. Senova / FAW / Lifan / Saipa
  senova_faw_lifan: {
    senova_a1: ['1300', '1500'],
    senova_x25: ['1500'],
    faw_n5: ['1300', '1600'],
    lifan_320_520_620: ['1300', '1600'],
    saipa_tiba: ['1300', '1500']
  },

  // 59. XPENG
  xpeng: {
    g6: ['ev'],
    g9: ['ev'],
    p7_plus: ['ev'],
    m03: ['ev']
  },

  // 60. Zeekr / Rox / Avatr / Deepal / Tesla
  zeekr_ev_others: {
    zeekr_001: ['ev'],
    rox_01: ['hybrid'],
    avatr_07_11: ['ev', 'hybrid'],
    deepal_s07: ['ev', 'hybrid'],
    im_5_6: ['ev'],
    arcfox_t5_s5: ['ev'],
    leapmotor_c10_t03: ['ev', 'hybrid'],
    tesla_model_3_y: ['ev']
  },

  tesla: {
    model_3: ['ev'],
    model_y: ['ev'],
    model_s: ['ev'],
    model_x: ['ev']
  },

  // 61. Commercial Microbus (King Long / Golden Dragon / Victory / Karry)
  commercial_microbus: {
    king_long: ['2200', '2400', '2700'],
    golden_dragon: ['2200', '2400', '2700'],
    jinbei: ['2200', '2400'],
    victory_v1_v2: ['1300', '1500'],
    karry_q22: ['1200'],
    shineray_x30s: ['1300', '1500']
  }
});

const MAKE_ALIASES = Object.freeze({
  'mercedes-benz': 'mercedes_benz',
  mercedes: 'mercedes_benz',
  'مرسيدس': 'mercedes_benz',
  'مرسيدس بنز': 'mercedes_benz',
  vw: 'volkswagen',
  'فولكس فاجن': 'volkswagen',
  'فولكس': 'volkswagen',
  'هيونداي': 'hyundai',
  'تويوتا': 'toyota',
  'نيسان': 'nissan',
  'كيا': 'kia',
  'ميتسوبيشي': 'mitsubishi',
  'شيفروليه': 'chevrolet',
  'دايو': 'daewoo',
  'سوزوكي': 'suzuki',
  'شيري': 'chery',
  'ام جي': 'mg',
  'إم جي': 'mg',
  'رينو': 'renault',
  'بيجو': 'peugeot',
  'فيات': 'fiat',
  'أوبل': 'opel',
  'اوبل': 'opel',
  'سكودا': 'skoda',
  'بي ام دبليو': 'bmw',
  'بي إم دبليو': 'bmw',
  'جيلي': 'geely',
  'بي واي دي': 'byd',
  'جيتور': 'jetour',
  'شانجان': 'changan',
  'هافال': 'haval',
  'سيتروين': 'citroen',
  'سيات': 'seat',
  'كوبرا': 'cupra',
  'أودي': 'audi',
  'اودي': 'audi',
  'فورد': 'ford',
  'جيب': 'jeep',
  'هوندا': 'honda',
  'مازدا': 'mazda',
  'سوبارو': 'subaru',
  'لادا': 'lada',
  'إسبيرانزا': 'speranza',
  'اسبيرانزا': 'speranza',
  'بروتون': 'proton',
  'دايهاتسو': 'daihatsu',
  'جاك': 'jac',
  'بايك': 'baic',
  'جي إيه سي': 'gac',
  'ساوايست': 'soueast',
  'دونج فينج': 'dongfeng',
  'بريليانس': 'brilliance',
  'جلوري': 'dfsk',
  'بيستون': 'bestune',
  'كايي': 'kaiyi',
  'إكسيد': 'exeed',
  'فولفو': 'volvo',
  'لاند روفر': 'land_rover',
  'بورش': 'porsche',
  'ألفا روميو': 'alfa_romeo',
  'ميني': 'mini',
  'إيسوزو': 'isuzu',
  'دودج': 'dodge_chrysler',
  'زوتي': 'zotye',
  'إكس بينج': 'xpeng'
});

function normalizeKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-/]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function resolveMakeKey(make) {
  const raw = String(make || '').trim().toLowerCase();
  if (!raw) return '';
  if (MODEL_ENGINE_CC_MAP[raw]) return raw;
  if (MAKE_ALIASES[raw]) return MAKE_ALIASES[raw];
  const slug = normalizeKey(raw);
  if (MODEL_ENGINE_CC_MAP[slug]) return slug;
  if (MAKE_ALIASES[slug]) return MAKE_ALIASES[slug];
  return slug;
}

/**
 * Returns the canonical Egyptian-market engine displacement option objects for a given make & model.
 * - Always resolves to valid entries in ENGINE_CC_OPTIONS.
 * - Includes `all` when `includeAllOption: true` (default false unless requested).
 * - When `showAll: true` or when make/model is empty/unknown, returns the full Egyptian market CC list.
 */
export function getEngineCCOptionsForModel(make, model, options = {}) {
  const includeAllOption = Boolean(options?.includeAllOption);
  const showAll = Boolean(options?.showAll);

  const allSpecific = ENGINE_CC_OPTIONS.filter(opt => opt.code !== 'all');
  if (showAll) {
    return includeAllOption ? [...ENGINE_CC_OPTIONS] : [...allSpecific];
  }

  const makeKey = resolveMakeKey(make);
  const modelKey = normalizeKey(model);

  let codes = null;
  if (makeKey && modelKey && MODEL_ENGINE_CC_MAP[makeKey]) {
    const makeModels = MODEL_ENGINE_CC_MAP[makeKey];
    if (makeModels[modelKey]) {
      codes = makeModels[modelKey];
    } else {
      // Prefix/substring fallback for legacy model strings (e.g. "corolla" -> corolla_*, "elantra" -> elantra_*)
      const matchedCodes = new Set();
      for (const [k, list] of Object.entries(makeModels)) {
        if (k.startsWith(modelKey) || modelKey.startsWith(k)) {
          list.forEach(c => matchedCodes.add(c));
        }
      }
      if (matchedCodes.size > 0) codes = [...matchedCodes];
    }
  } else if (makeKey && !modelKey && MODEL_ENGINE_CC_MAP[makeKey]) {
    // Union of all CCs offered by this brand in Egypt
    const brandSet = new Set();
    for (const list of Object.values(MODEL_ENGINE_CC_MAP[makeKey])) {
      list.forEach(c => brandSet.add(c));
    }
    if (brandSet.size > 0) {
      codes = ENGINE_CC_OPTIONS.map(o => o.code).filter(c => brandSet.has(c));
    }
  }

  if (!codes || codes.length === 0) {
    return includeAllOption ? [...ENGINE_CC_OPTIONS] : [...allSpecific];
  }

  const resolved = codes
    .map(code => ENGINE_CC_MAP.get(code))
    .filter(Boolean);

  if (includeAllOption) {
    return [ENGINE_CC_MAP.get('all'), ...resolved];
  }
  return resolved;
}

/**
 * Returns whether a specific make+model has an explicit curated Egyptian CC mapping
 * (used to decide whether to show the "أخرى / عرض كل السعات" escape hatch).
 */
export function hasCuratedModelEngineCC(make, model) {
  const makeKey = resolveMakeKey(make);
  const modelKey = normalizeKey(model);
  return Boolean(makeKey && modelKey && MODEL_ENGINE_CC_MAP[makeKey] && MODEL_ENGINE_CC_MAP[makeKey][modelKey]);
}

/**
 * Helper to populate a standard HTML <select> element with cascading CC options for a given make & model,
 * including an optional "أخرى / عرض كل السعات" escape hatch for Gulf / disabled-import trims.
 */
export function populateEngineCCSelect(selectEl, {
  make = '',
  model = '',
  selectedValue = '',
  lang = 'ar',
  includeEmptyOption = true,
  emptyLabelAr = 'سعة المحرك (اختياري)',
  emptyLabelEn = 'Engine CC (Optional)',
  includeAllOption = false,
  showAll = false,
  includeShowAllEscapeHatch = true
} = {}) {
  if (!selectEl) return;

  const normalizedSelected = normalizeEngineCC(selectedValue) || '';
  let useShowAll = Boolean(showAll);

  const curatedList = getEngineCCOptionsForModel(make, model, {
    includeAllOption,
    showAll: false
  });

  // If the current selectedValue is a valid specific CC not present in the curated list, auto-expand to all CCs
  if (
    !useShowAll &&
    normalizedSelected &&
    normalizedSelected !== 'all' &&
    !curatedList.some(opt => opt.code === normalizedSelected)
  ) {
    useShowAll = true;
  }

  const optionsList = useShowAll
    ? getEngineCCOptionsForModel(make, model, { includeAllOption, showAll: true })
    : curatedList;

  const hasNarrowedList =
    !useShowAll &&
    optionsList.filter(o => o.code !== 'all').length < ENGINE_CC_OPTIONS.length - 1;

  selectEl.innerHTML = '';

  if (includeEmptyOption) {
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = lang === 'en' ? emptyLabelEn : emptyLabelAr;
    selectEl.appendChild(emptyOpt);
  }

  for (const item of optionsList) {
    const opt = document.createElement('option');
    opt.value = item.code;
    opt.textContent = lang === 'en' ? item.en : item.ar;
    selectEl.appendChild(opt);
  }

  if (includeShowAllEscapeHatch && hasNarrowedList) {
    const escapeOpt = document.createElement('option');
    escapeOpt.value = ENGINE_CC_SHOW_ALL_SENTINEL;
    escapeOpt.textContent = lang === 'en' ? 'Other / Show all displacements...' : 'أخرى / عرض كل السعات...';
    selectEl.appendChild(escapeOpt);
  }

  selectEl.dataset.ccShowAll = useShowAll ? '1' : '0';
  if (normalizedSelected && [...selectEl.options].some(o => o.value === normalizedSelected)) {
    selectEl.value = normalizedSelected;
  } else {
    selectEl.value = includeEmptyOption ? '' : (optionsList[0]?.code || '');
  }
}

export { MODEL_ENGINE_CC_MAP };
