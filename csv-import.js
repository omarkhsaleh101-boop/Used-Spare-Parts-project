import { assertCsvTextSize, MAX_CSV_IMPORT_ROWS } from './limits-and-guards.js';
import {
  getVehicleBucketKey,
  resolveCanonicalVehicle
} from './src/lib/vehicle-catalog.js';
import {
  POSITION_TYPES,
  getPartPositionType,
  getPositionOptions,
  isValidCategory,
  isValidPositionForPart,
  isValidSubcategory,
  normalizePositionValue,
  resolveLegacyCategoryAndPart
} from './product-categories.js';
import {
  PART_TYPES,
  localizeManufacturerCountry,
  normalizeConditionGrade,
  normalizePartType,
  parsePartCondition
} from './src/lib/part-condition.js';
import { normalizeEngineCC } from './src/data/engineDisplacements.js';

const ARABIC_DIGIT_MAP = Object.freeze({
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
});

function toAsciiDigits(value) {
  return String(value ?? '').replace(/[٠-٩۰-۹]/g, ch => ARABIC_DIGIT_MAP[ch] || ch);
}

const HEADER_ALIAS_MAP = new Map([
  // ID
  ['id', 'id'],
  ['listing_id', 'id'],
  ['product_id', 'id'],
  ['المعرف', 'id'],
  ['معرف القطعة', 'id'],
  ['كود النظام', 'id'],
  // Part name
  ['partname', 'partName'],
  ['part_name', 'partName'],
  ['part name', 'partName'],
  ['name', 'partName'],
  ['title', 'partName'],
  ['اسم القطعة', 'partName'],
  ['اسم القطعه', 'partName'],
  ['القطعة', 'partName'],
  // Part number / OEM
  ['partnumber', 'partNumber'],
  ['part_number', 'partNumber'],
  ['part number', 'partNumber'],
  ['oem', 'partNumber'],
  ['sku', 'partNumber'],
  ['الرقم التعريفي', 'partNumber'],
  ['رقم القطعة', 'partNumber'],
  ['رقم القطعه', 'partNumber'],
  ['كود القطعة', 'partNumber'],
  // Make
  ['make', 'make'],
  ['brand', 'make'],
  ['car_make', 'make'],
  ['الماركة', 'make'],
  ['الماركه', 'make'],
  ['ماركة السيارة', 'make'],
  ['ماركه السياره', 'make'],
  ['الشركة المصنعة', 'make'],
  // Model
  ['model', 'model'],
  ['car_model', 'model'],
  ['الموديل', 'model'],
  ['موديل السيارة', 'model'],
  ['موديل السياره', 'model'],
  // Year
  ['year', 'year'],
  ['years', 'year'],
  ['model_year', 'year'],
  ['السنة', 'year'],
  ['السنه', 'year'],
  ['سنة الصنع', 'year'],
  ['سنه الصنع', 'year'],
  ['سنوات الصنع', 'year'],
  // Engine displacement (CC)
  ['enginecc', 'engineCC'],
  ['engine_cc', 'engineCC'],
  ['engine cc', 'engineCC'],
  ['cc', 'engineCC'],
  ['displacement', 'engineCC'],
  ['engine_displacement', 'engineCC'],
  ['سعة المحرك', 'engineCC'],
  ['سعه المحرك', 'engineCC'],
  ['سعة الموتور', 'engineCC'],
  ['سعه الموتور', 'engineCC'],
  ['السعة اللترية', 'engineCC'],
  ['السعه اللتريه', 'engineCC'],
  ['سي سي', 'engineCC'],
  // Category
  ['category', 'category'],
  ['التصنيف', 'category'],
  ['تصنيف القطعة', 'category'],
  ['التصنيف الرئيسي', 'category'],
  ['القسم', 'category'],
  // Subcategory
  ['subcategory', 'subcategory'],
  ['sub_category', 'subcategory'],
  ['part_category', 'subcategory'],
  ['نوع القطعة', 'subcategory'],
  ['نوع القطعه', 'subcategory'],
  ['التصنيف الفرعي', 'subcategory'],
  // Position / Side
  ['position', 'position'],
  ['side', 'position'],
  ['part_position', 'position'],
  ['partposition', 'position'],
  ['الجهة', 'position'],
  ['الجهه', 'position'],
  ['الموضع', 'position'],
  ['الاتجاه', 'position'],
  ['الجهة / الموضع', 'position'],
  ['الجهه / الموضع', 'position'],
  ['الجهة والموضع', 'position'],
  ['جهة التركيب', 'position'],
  // Part condition type (used/new)
  ['parttype', 'partType'],
  ['part_type', 'partType'],
  ['part type', 'partType'],
  ['condition', 'partType'],
  ['الحالة', 'partType'],
  ['الحاله', 'partType'],
  ['حالة القطعة', 'partType'],
  ['حاله القطعه', 'partType'],
  ['نوع الحالة', 'partType'],
  ['جديد أم استيراد', 'partType'],
  ['جديد ام استيراد', 'partType'],
  // Used condition grade
  ['conditiongrade', 'conditionGrade'],
  ['condition_grade', 'conditionGrade'],
  ['condition grade', 'conditionGrade'],
  ['grade', 'conditionGrade'],
  ['درجة الحالة', 'conditionGrade'],
  ['درجه الحاله', 'conditionGrade'],
  ['درجة الحالة للاستيراد', 'conditionGrade'],
  ['مستوى الحالة', 'conditionGrade'],
  // Manufacturer country (new parts)
  ['manufacturercountry', 'manufacturerCountry'],
  ['manufacturer_country', 'manufacturerCountry'],
  ['manufacturer country', 'manufacturerCountry'],
  ['country', 'manufacturerCountry'],
  ['بلد التصنيع', 'manufacturerCountry'],
  ['بلد التصنيع للجديد', 'manufacturerCountry'],
  ['بلد المنشأ', 'manufacturerCountry'],
  ['بلد المنشا', 'manufacturerCountry'],
  // Source / notes
  ['source', 'source'],
  ['المصدر', 'source'],
  ['المصدر / ملاحظات', 'source'],
  ['المصدر وملاحظات', 'source'],
  ['ملاحظات', 'source'],
  // Price
  ['price', 'price'],
  ['السعر', 'price'],
  ['السعر ج.م', 'price'],
  ['السعر بالجنيه', 'price'],
  // Warranty days
  ['warrantydays', 'warrantyDays'],
  ['warranty_days', 'warrantyDays'],
  ['warranty', 'warrantyDays'],
  ['الضمان', 'warrantyDays'],
  ['الضمان أيام', 'warrantyDays'],
  ['الضمان ايام', 'warrantyDays'],
  ['الضمان بالأيام', 'warrantyDays'],
  ['أيام الضمان', 'warrantyDays'],
  ['ايام الضمان', 'warrantyDays'],
  ['مدة الضمان', 'warrantyDays'],
  // Quantity
  ['quantity', 'quantity'],
  ['qty', 'quantity'],
  ['stock', 'quantity'],
  ['الكمية', 'quantity'],
  ['الكميه', 'quantity'],
  ['المخزون', 'quantity'],
  // Photo URL
  ['photourl', 'photoUrl'],
  ['photo_url', 'photoUrl'],
  ['image', 'photoUrl'],
  ['image_url', 'photoUrl'],
  ['رابط الصورة', 'photoUrl'],
  ['رابط الصوره', 'photoUrl'],
  ['الصورة', 'photoUrl']
]);

function normalizeHeaderLookupKey(rawHeader) {
  return String(rawHeader ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/[*✱★]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function mapImportHeader(rawHeader) {
  const trimmed = String(rawHeader ?? '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return '';
  const directLower = trimmed.toLowerCase();
  if (HEADER_ALIAS_MAP.has(directLower)) {
    return HEADER_ALIAS_MAP.get(directLower);
  }
  const normalizedKey = normalizeHeaderLookupKey(trimmed);
  if (HEADER_ALIAS_MAP.has(normalizedKey)) {
    return HEADER_ALIAS_MAP.get(normalizedKey);
  }
  // Check Arabic aliases normalized with the same key transform
  for (const [alias, canonical] of HEADER_ALIAS_MAP.entries()) {
    if (normalizeHeaderLookupKey(alias) === normalizedKey) {
      return canonical;
    }
  }
  return trimmed;
}

function detectCsvDelimiter(input) {
  let commaCount = 0;
  let semicolonCount = 0;
  let tabCount = 0;
  let quoted = false;
  let sawContent = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      sawContent = true;
    } else if (ch === '\n' || ch === '\r') {
      if (sawContent) break;
    } else {
      if (ch.trim() !== '') sawContent = true;
      if (ch === ',') commaCount += 1;
      else if (ch === ';') semicolonCount += 1;
      else if (ch === '\t') tabCount += 1;
    }
  }

  if (semicolonCount > commaCount && semicolonCount >= tabCount) return ';';
  if (tabCount > commaCount && tabCount > semicolonCount) return '\t';
  return ',';
}

export function parseCsv(text) {
  assertCsvTextSize(text);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;
  const input = text.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(input);

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        closedQuote = true;
      } else {
        field += char;
      }
    } else if (char === '"' && field === '' && !closedQuote) {
      quoted = true;
    } else if (char === delimiter || char === '\n' || char === '\r') {
      row.push(field);
      field = '';
      closedQuote = false;
      if (char !== delimiter) {
        if (char === '\r' && input[i + 1] === '\n') i++;
        if (row.some(value => value.trim() !== '')) rows.push(row);
        row = [];
      }
    } else if (closedQuote && (char === ' ' || (delimiter !== '\t' && char === '\t'))) {
      continue;
    } else if (char === '"' || closedQuote) {
      throw new Error('ملف CSV غير صالح: تحقق من علامات الاقتباس.');
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('ملف CSV غير صالح: تحقق من علامات الاقتباس.');
  row.push(field);
  if (row.some(value => value.trim() !== '')) rows.push(row);
  return rows;
}

export function normalizeImportVehicleFields(row = {}) {
  let rawMake = String(row.make ?? '').trim();
  let rawModel = String(row.model ?? '').trim();
  const rawYear = toAsciiDigits(String(row.year ?? '').trim());

  // Support Excel dropdown format "الماركة | الموديل" (e.g. "تويوتا | كورولا (2014-2019) E170")
  if (rawModel.includes('|')) {
    const [prefixMake, ...restModel] = rawModel.split('|');
    const cleanedModel = restModel.join('|').trim();
    const cleanedPrefixMake = prefixMake.trim();
    if (cleanedModel) {
      rawModel = cleanedModel;
      if (!rawMake && cleanedPrefixMake) {
        rawMake = cleanedPrefixMake;
      }
    }
  }

  if (!rawMake && !rawModel) return row;

  let resolved = resolveCanonicalVehicle(rawMake, rawModel, {
    year: rawYear,
    inferGenerationFromYear: true
  });

  // Fallback for dropdown labels with trailing year/generation parentheticals like "إلنترا AD (2017-2020)" or "كورولا (2014-2019) E170"
  if (!resolved.modelEntry && rawModel) {
    const strippedParen = rawModel.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (strippedParen && strippedParen !== rawModel) {
      const retry = resolveCanonicalVehicle(rawMake, strippedParen, {
        year: rawYear,
        inferGenerationFromYear: true
      });
      if (retry.modelEntry || retry.legacyFamily) {
        resolved = retry;
      }
    }
    if (!resolved.modelEntry) {
      const strippedCode = rawModel.replace(/\s+[A-Z]\d{2,3}\b/gi, '').replace(/\s+/g, ' ').trim();
      if (strippedCode && strippedCode !== rawModel) {
        const retryCode = resolveCanonicalVehicle(rawMake, strippedCode, {
          year: rawYear,
          inferGenerationFromYear: true
        });
        if (retryCode.modelEntry || retryCode.legacyFamily) {
          resolved = retryCode;
        }
      }
    }
  }

  return {
    ...row,
    ...(rawMake ? { make: resolved.makeEntry ? resolved.makeSlug : rawMake } : {}),
    ...(rawModel ? { model: (resolved.modelEntry || resolved.legacyFamily) ? resolved.modelSlug : rawModel } : {})
  };
}

export function normalizeImportRowObject(rawRow = {}) {
  const normalized = { ...rawRow };

  // Convert Eastern Arabic / Persian numerals in numeric-like fields
  for (const key of ['year', 'price', 'warrantyDays', 'quantity']) {
    if (normalized[key] !== undefined && normalized[key] !== null) {
      let cleaned = toAsciiDigits(String(normalized[key])).trim();
      if (key === 'price' && cleaned) {
        cleaned = cleaned.replace(/[,٬\s]+/g, '').replace(/(?:ج\.?م\.?|egp)$/i, '').trim();
      }
      normalized[key] = cleaned;
    }
  }

  // Support Excel dropdown format "التصنيف | نوع القطعة" (e.g. "عفشة ودركسيون | مساعد")
  let rawCategory = String(normalized.category ?? '').trim();
  let rawSubcategory = String(normalized.subcategory ?? '').trim();
  let rawPosition = String(normalized.position ?? '').trim();
  if (rawSubcategory.includes('|')) {
    const [prefixCat, ...restSub] = rawSubcategory.split('|');
    const cleanedSub = restSub.join('|').trim();
    const cleanedPrefixCat = prefixCat.trim();
    if (cleanedSub) {
      rawSubcategory = cleanedSub;
      if (!rawCategory && cleanedPrefixCat) {
        rawCategory = cleanedPrefixCat;
      }
    }
  }

  // Backward-compatible resolution for legacy category/subcategory strings into canonical 2-level catalog
  if (rawCategory || rawSubcategory) {
    const isAlreadyExact = rawCategory && isValidCategory(rawCategory) && (!rawSubcategory || isValidSubcategory(rawCategory, rawSubcategory));
    if (!isAlreadyExact) {
      const legacyMapped = resolveLegacyCategoryAndPart(rawCategory, rawSubcategory, rawPosition);
      if (legacyMapped.category && isValidCategory(legacyMapped.category)) {
        // Only rewrite when the legacy mapping produces a valid canonical category/part pair
        if (!rawSubcategory || isValidSubcategory(legacyMapped.category, legacyMapped.subcategory)) {
          rawCategory = legacyMapped.category;
          rawSubcategory = legacyMapped.subcategory;
          if (!rawPosition && legacyMapped.position) {
            rawPosition = legacyMapped.position;
          }
        }
      }
    }
  }

  if (normalized.category !== undefined || rawCategory) normalized.category = rawCategory;
  if (normalized.subcategory !== undefined || rawSubcategory) normalized.subcategory = rawSubcategory;

  const partPositionType = rawSubcategory ? getPartPositionType(rawSubcategory, rawCategory) : POSITION_TYPES.NONE;
  if (partPositionType === POSITION_TYPES.NONE) {
    normalized.position = '';
  } else if (rawPosition) {
    const canonicalPos = normalizePositionValue(rawPosition, partPositionType);
    normalized.position = canonicalPos || rawPosition;
  } else if (normalized.position !== undefined) {
    normalized.position = '';
  }

  // Normalize optional structured condition fields
  const rawPartType = String(normalized.partType ?? '').trim();
  const rawGrade = String(normalized.conditionGrade ?? '').trim();
  const rawCountry = String(normalized.manufacturerCountry ?? '').trim();

  if (rawPartType) {
    normalized.partType = normalizePartType(rawPartType);
    if (normalized.partType === PART_TYPES.NEW) {
      const parsedFromText = parsePartCondition({ condition: rawPartType });
      if (!rawCountry && parsedFromText.manufacturerCountry) {
        normalized.manufacturerCountry = localizeManufacturerCountry(parsedFromText.manufacturerCountry, 'ar');
      }
      normalized.conditionGrade = '';
    } else if (!rawGrade) {
      const gradeFromText = normalizeConditionGrade(rawPartType) || parsePartCondition({ condition: rawPartType }).conditionGrade;
      if (gradeFromText && /ممتاز|جيد|نظيف|كسر زيرو|perfect|fair|آثار/i.test(rawPartType)) {
        normalized.conditionGrade = gradeFromText;
      }
    }
  } else if (rawCountry && !rawGrade) {
    normalized.partType = PART_TYPES.NEW;
  }

  if (rawGrade && normalized.partType !== PART_TYPES.NEW) {
    const canonicalGrade = normalizeConditionGrade(rawGrade);
    normalized.conditionGrade = canonicalGrade || rawGrade;
  }

  if (rawCountry) {
    normalized.manufacturerCountry = localizeManufacturerCountry(rawCountry, 'ar');
  }

  // Normalize optional engine displacement (CC)
  const rawEngineCC = String(normalized.engineCC ?? normalized.engine_cc ?? '').trim();
  if (rawEngineCC) {
    const canonicalCC = normalizeEngineCC(rawEngineCC);
    normalized.engineCC = canonicalCC || rawEngineCC;
  } else if (normalized.engineCC !== undefined || normalized.engine_cc !== undefined) {
    normalized.engineCC = '';
  }

  // Normalize vehicle make/model (including "الماركة | الموديل" dropdown values)
  return normalizeImportVehicleFields(normalized);
}

export function parseImportRows(text, { maxRows = MAX_CSV_IMPORT_ROWS } = {}) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('الملف فارغ أو لا يحتوي على صفوف صالحة.');
  const dataRows = rows.slice(1);
  if (dataRows.length > maxRows) {
    throw new Error(`عدد الصفوف في ملف CSV يتجاوز الحد الأقصى المسموح به (${maxRows} صف لكل عملية استيراد).`);
  }
  const headers = rows[0].map(header => mapImportHeader(header));
  if (headers.some(header => !header) || new Set(headers).size !== headers.length) {
    throw new Error('ملف CSV غير صالح: أسماء الأعمدة فارغة أو مكررة.');
  }
  return dataRows.map((values, index) => {
    if (values.length > headers.length) {
      throw new Error(`ملف CSV غير صالح: يحتوي الصف ${index + 2} على أعمدة إضافية.`);
    }
    const rawRow = Object.fromEntries(headers.map((header, i) => [header, (values[i] || '').trim()]));
    return normalizeImportRowObject(rawRow);
  });
}

export function isValidYearValue(yearNum) {
  return Number.isInteger(yearNum) && yearNum >= 1900 && yearNum <= 2099;
}

const MAX_YEAR_CACHE_ENTRIES = 500;
const yearParseCache = new Map();

function setYearCache(key, value) {
  if (yearParseCache.has(key)) {
    yearParseCache.delete(key);
  } else if (yearParseCache.size >= MAX_YEAR_CACHE_ENTRIES) {
    const oldestKey = yearParseCache.keys().next().value;
    if (oldestKey !== undefined) yearParseCache.delete(oldestKey);
  }
  yearParseCache.set(key, value);
}

export function parseYearField(yearStr) {
  const raw = toAsciiDigits(String(yearStr ?? '')).trim();
  if (!raw) return { isValid: false, years: [], error: 'سنة الصنع مطلوبة (year)' };

  const cached = yearParseCache.get(raw);
  if (cached) return cached;

  let result;
  // Check if it's a range like "2014-2019", "2014 - 2019", "2014–2019"
  const rangeMatch = raw.match(/^(\d{4})\s*[-–—]\s*(\d{4})$/);
  if (rangeMatch) {
    const startYear = parseInt(rangeMatch[1], 10);
    const endYear = parseInt(rangeMatch[2], 10);
    if (!isValidYearValue(startYear) || !isValidYearValue(endYear)) {
      result = { isValid: false, years: [], error: 'سنوات الصنع يجب أن تكون أعوام صحيحة (year)' };
    } else if (startYear > endYear) {
      result = { isValid: false, years: [], error: 'بداية نطاق السنوات يجب أن تسبق نهايته (year)' };
    } else {
      const years = [];
      for (let y = startYear; y <= endYear; y++) {
        years.push(String(y));
      }
      result = { isValid: true, years, isRange: true, startYear, endYear, formatted: `${startYear}-${endYear}` };
    }
    setYearCache(raw, result);
    return result;
  }

  // Check if comma, semicolon, or slash separated years/ranges e.g. "2014, 2015, 2016", "2014/2015", or "2014-2016, 2018-2020"
  const parts = raw.split(/[,;/]+/).map(p => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    const years = [];
    for (const part of parts) {
      const subRange = part.match(/^(\d{4})\s*[-–—]\s*(\d{4})$/);
      if (subRange) {
        const startYear = parseInt(subRange[1], 10);
        const endYear = parseInt(subRange[2], 10);
        if (!isValidYearValue(startYear) || !isValidYearValue(endYear)) {
          result = { isValid: false, years: [], error: 'سنوات الصنع يجب أن تكون أعوام صحيحة (year)' };
          setYearCache(raw, result);
          return result;
        }
        if (startYear > endYear) {
          result = { isValid: false, years: [], error: 'بداية نطاق السنوات يجب أن تسبق نهايته (year)' };
          setYearCache(raw, result);
          return result;
        }
        for (let y = startYear; y <= endYear; y++) {
          years.push(String(y));
        }
        continue;
      }
      if (!/^\d{4}$/.test(part) || !isValidYearValue(parseInt(part, 10))) {
        result = { isValid: false, years: [], error: 'سنوات الصنع يجب أن تتكون من 4 أرقام لكل عام (year)' };
        setYearCache(raw, result);
        return result;
      }
      years.push(part);
    }
    const uniqueSortedYears = [...new Set(years)].sort((a, b) => Number(a) - Number(b));
    result = { isValid: true, years: uniqueSortedYears, formatted: formatCompactYearField(uniqueSortedYears) };
    setYearCache(raw, result);
    return result;
  }

  // Check single 4-digit year
  if (/^\d{4}$/.test(raw) && isValidYearValue(parseInt(raw, 10))) {
    result = { isValid: true, years: [raw], formatted: raw };
    setYearCache(raw, result);
    return result;
  }

  result = { isValid: false, years: [], error: 'سنة الصنع غير صالحة. استخدم عامًا (مثل 2016) أو نطاقًا (مثل 2014-2019) أو قائمة سنوات (year)' };
  setYearCache(raw, result);
  return result;
}

export function formatCompactYearField(input, { maxLength = 40 } = {}) {
  let numericYears = [];
  if (Array.isArray(input) || input instanceof Set) {
    numericYears = Array.from(input)
      .map(y => parseInt(String(y ?? '').trim(), 10))
      .filter(y => isValidYearValue(y));
  } else {
    const raw = String(input ?? '').trim();
    if (!raw) return '';
    const parsed = parseYearField(raw);
    if (!parsed.isValid || !parsed.years.length) {
      return raw.slice(0, maxLength);
    }
    numericYears = parsed.years
      .map(y => parseInt(y, 10))
      .filter(y => isValidYearValue(y));
  }

  const uniqueSorted = [...new Set(numericYears)].sort((a, b) => a - b);
  if (!uniqueSorted.length) {
    return typeof input === 'string' ? input.trim().slice(0, maxLength) : '';
  }

  const segments = [];
  let rangeStart = uniqueSorted[0];
  let rangeEnd = uniqueSorted[0];

  for (let i = 1; i < uniqueSorted.length; i++) {
    const curr = uniqueSorted[i];
    if (curr === rangeEnd + 1) {
      rangeEnd = curr;
    } else {
      segments.push(rangeStart === rangeEnd ? String(rangeStart) : `${rangeStart}-${rangeEnd}`);
      rangeStart = curr;
      rangeEnd = curr;
    }
  }
  segments.push(rangeStart === rangeEnd ? String(rangeStart) : `${rangeStart}-${rangeEnd}`);

  const compact = segments.join(', ');
  if (compact.length <= maxLength) {
    return compact;
  }

  const minYear = uniqueSorted[0];
  const maxYear = uniqueSorted[uniqueSorted.length - 1];
  const span = minYear === maxYear ? String(minYear) : `${minYear}-${maxYear}`;
  return span.slice(0, maxLength);
}

export function matchesYear(listingYear, searchYear) {
  const normSearch = String(searchYear ?? '').trim();
  if (!normSearch || normSearch.toLowerCase() === 'all') return true;

  const parsed = parseYearField(listingYear);
  if (parsed.isValid) {
    return parsed.years.includes(normSearch);
  }
  return String(listingYear ?? '').trim() === normSearch;
}

const STOCK_INDEX_TAG = Symbol('stockMatchIndex');
const stockArrayIndexCache = new WeakMap();

function normalizeMatchField(val) {
  return String(val ?? '').trim().toLowerCase();
}

export function createStockMatchIndex(stockListings = []) {
  const byVehicle = new Map();
  if (!Array.isArray(stockListings)) {
    return { [STOCK_INDEX_TAG]: true, byVehicle, size: 0 };
  }

  for (const item of stockListings) {
    if (!item) continue;
    const numPrice = Number(item.price);
    const hasPrice = Number.isFinite(numPrice) && numPrice > 0;
    const partNumber = String(item.partNumber ?? '').trim();
    const hasPartNumber = partNumber !== '';
    if (!hasPrice && !hasPartNumber) continue;

    const rawMake = String(item.make ?? '').trim();
    const rawModel = String(item.model ?? '').trim();
    if (!rawMake || !rawModel) continue;

    const bucketKey = getVehicleBucketKey(rawMake, rawModel);
    const canon = resolveCanonicalVehicle(rawMake, rawModel);
    const yearParsed = parseYearField(item.year);
    const entry = {
      item,
      rawMake,
      rawModel,
      canonicalModelSlug: canon.modelEntry ? canon.modelEntry.slug : '',
      yearRaw: normalizeMatchField(item.year),
      yearParsed,
      yearsSet: yearParsed.isValid ? new Set(yearParsed.years) : null,
      partName: normalizeMatchField(item.partName),
      category: normalizeMatchField(item.category),
      subcategory: normalizeMatchField(item.subcategory),
      hasPrice,
      price: hasPrice ? numPrice : null,
      hasPartNumber,
      partNumber: hasPartNumber ? partNumber : '',
      timestamp: String(item.updatedAt || item.createdAt || '')
    };

    const bucket = byVehicle.get(bucketKey);
    if (bucket) bucket.push(entry);
    else byVehicle.set(bucketKey, [entry]);
  }

  return { [STOCK_INDEX_TAG]: true, byVehicle, size: stockListings.length };
}

function isBetterCandidate(next, current) {
  if (!current) return true;
  if (next.score !== current.score) return next.score > current.score;
  return next.timestamp.localeCompare(current.timestamp) > 0;
}

export function findMatchingStockListing(stockListingsOrIndex, targetPart) {
  if (!stockListingsOrIndex || !targetPart) return null;

  let index;
  if (stockListingsOrIndex[STOCK_INDEX_TAG]) {
    index = stockListingsOrIndex;
  } else if (Array.isArray(stockListingsOrIndex)) {
    const cached = stockArrayIndexCache.get(stockListingsOrIndex);
    if (cached && cached.size === stockListingsOrIndex.length) {
      index = cached;
    } else {
      index = createStockMatchIndex(stockListingsOrIndex);
      stockArrayIndexCache.set(stockListingsOrIndex, index);
    }
  } else {
    return null;
  }

  const rawTargetMake = String(targetPart.make ?? '').trim();
  const rawTargetModel = String(targetPart.model ?? '').trim();
  const tYearRaw = normalizeMatchField(targetPart.year);
  const tPartName = normalizeMatchField(targetPart.partName);
  const tCategory = normalizeMatchField(targetPart.category);
  const tSubcategory = normalizeMatchField(targetPart.subcategory);

  if (!rawTargetMake || !rawTargetModel || (!tPartName && !tSubcategory)) return null;

  const bucketKey = getVehicleBucketKey(rawTargetMake, rawTargetModel);
  const bucket = index.byVehicle.get(bucketKey);
  if (!bucket || bucket.length === 0) return null;

  const targetCanon = resolveCanonicalVehicle(rawTargetMake, rawTargetModel);
  const targetModelSlug = targetCanon.modelEntry ? targetCanon.modelEntry.slug : '';
  const tYearParsed = parseYearField(targetPart.year);

  let best = null;
  let bestWithPrice = null;
  let bestWithPartNumber = null;

  for (const entry of bucket) {
    if (entry.canonicalModelSlug && targetModelSlug && entry.canonicalModelSlug !== targetModelSlug) continue;
    const iYearParsed = entry.yearParsed;
    const exactYearMatch = (tYearRaw && entry.yearRaw === tYearRaw) || (
      tYearParsed.isValid &&
      iYearParsed.isValid &&
      tYearParsed.years.length === iYearParsed.years.length &&
      tYearParsed.years.every((y, idx) => y === iYearParsed.years[idx])
    );
    const overlappingYearMatch = !exactYearMatch && (
      tYearParsed.isValid &&
      entry.yearsSet !== null &&
      tYearParsed.years.some(y => entry.yearsSet.has(y))
    );

    if (!exactYearMatch && !overlappingYearMatch) continue;

    const exactNameMatch = Boolean(
      tPartName &&
      entry.partName === tPartName &&
      (!tCategory || !entry.category || entry.category === tCategory) &&
      (!tSubcategory || !entry.subcategory || entry.subcategory === tSubcategory)
    );
    const exactSubcategoryMatch = Boolean(
      tSubcategory &&
      entry.subcategory === tSubcategory &&
      (!tCategory || !entry.category || entry.category === tCategory)
    );

    if (!exactNameMatch && !exactSubcategoryMatch) continue;

    const baseScore = (exactYearMatch ? 20 : 10) + (exactNameMatch && exactSubcategoryMatch ? 8 : exactNameMatch ? 6 : 4);
    const score = baseScore + (entry.hasPrice ? 2 : 0) + (entry.hasPartNumber ? 1 : 0);

    const candidate = {
      item: entry.item,
      score,
      timestamp: entry.timestamp,
      price: entry.price,
      partNumber: entry.partNumber
    };

    if (isBetterCandidate(candidate, best)) best = candidate;
    if (entry.hasPrice && isBetterCandidate(candidate, bestWithPrice)) bestWithPrice = candidate;
    if (entry.hasPartNumber && isBetterCandidate(candidate, bestWithPartNumber)) bestWithPartNumber = candidate;
  }

  if (!best) return null;

  const resolvedPrice = best.price !== null ? best.price : (bestWithPrice ? bestWithPrice.price : null);
  const resolvedPartNumber = best.partNumber || (bestWithPartNumber ? bestWithPartNumber.partNumber : '');

  return {
    ...best.item,
    ...(resolvedPrice !== null ? { price: resolvedPrice } : {}),
    ...(resolvedPartNumber ? { partNumber: resolvedPartNumber } : {})
  };
}

export function findMatchingStockPrice(stockListings, targetPart) {
  const matched = findMatchingStockListing(stockListings, targetPart);
  const numPrice = Number(matched?.price);
  return Number.isFinite(numPrice) && numPrice > 0 ? numPrice : null;
}

export function validateImportRow(row) {
  const errors = [];
  if (!row.partName?.trim()) errors.push('اسم القطعة مطلوب (partName)');
  if (!row.make?.trim()) errors.push('ماركة السيارة مطلوبة (make)');
  if (!row.model?.trim()) errors.push('موديل السيارة مطلوب (model)');
  if (!row.year?.trim()) {
    errors.push('سنة الصنع مطلوبة (year)');
  } else {
    const yearParsed = parseYearField(row.year);
    if (!yearParsed.isValid) {
      errors.push(yearParsed.error);
    }
  }
  const rawEngineCC = String(row.engineCC ?? row.engine_cc ?? '').trim();
  if (rawEngineCC && !normalizeEngineCC(rawEngineCC)) {
    errors.push('سعة المحرك غير صالحة. استخدم قيمة مثل 1600 أو 1500T أو جميع المحركات (engineCC)');
  }
  const rawCat = String(row.category ?? '').trim();
  const rawSub = String(row.subcategory ?? '').trim();
  const rawPosInput = String(row.position ?? '').trim();
  let effectiveCat = rawCat;
  let effectiveSub = rawSub;
  let effectivePos = rawPosInput;
  if (rawCat || rawSub) {
    const isDirectValid = rawCat && isValidCategory(rawCat) && (!rawSub || isValidSubcategory(rawCat, rawSub));
    if (!isDirectValid) {
      const legacyResolved = resolveLegacyCategoryAndPart(rawCat, rawSub, rawPosInput);
      if (rawCat && isValidCategory(legacyResolved.category)) {
        if (!rawSub) {
          effectiveCat = legacyResolved.category;
        } else if (isValidSubcategory(legacyResolved.category, legacyResolved.subcategory)) {
          // Only accept legacy subcategory when rawCat itself maps to that canonical category
          const catOnlyResolved = resolveLegacyCategoryAndPart(rawCat, '', '');
          if (catOnlyResolved.category === legacyResolved.category) {
            effectiveCat = legacyResolved.category;
            effectiveSub = legacyResolved.subcategory;
            if (!effectivePos && legacyResolved.position) {
              effectivePos = legacyResolved.position;
            }
          }
        }
      }
    }
  }
  if (rawCat && !isValidCategory(effectiveCat)) {
    errors.push('تصنيف القطعة غير صالح (category)');
  }
  if (rawSub) {
    if (!effectiveCat || !isValidSubcategory(effectiveCat, effectiveSub)) {
      errors.push('نوع القطعة غير متوافق مع التصنيف (subcategory)');
    } else {
      const posType = getPartPositionType(effectiveSub, effectiveCat);
      if (posType !== POSITION_TYPES.NONE) {
        if (!effectivePos) {
          const allowed = getPositionOptions(posType).map(o => o.ar).join(' / ');
          errors.push(`الجهة / الموضع مطلوبة لهذه القطعة: ${allowed} (position)`);
        } else if (!isValidPositionForPart(effectiveSub, effectivePos, effectiveCat)) {
          const allowed = getPositionOptions(posType).map(o => o.ar).join(' / ');
          errors.push(`الجهة / الموضع غير صالحة لهذه القطعة. القيم المتاحة: ${allowed} (position)`);
        }
      }
    }
  }
  const normalizedType = row.partType?.trim() ? normalizePartType(row.partType) : null;
  if (normalizedType === PART_TYPES.NEW) {
    const country = String(row.manufacturerCountry || '').trim();
    if (country.length < 2) {
      errors.push('بلد التصنيع مطلوب للقطعة الجديدة (manufacturerCountry)');
    } else if (country.length > 80) {
      errors.push('اسم بلد التصنيع طويل جداً (manufacturerCountry)');
    }
  } else if (row.conditionGrade?.trim() && !normalizeConditionGrade(row.conditionGrade)) {
    errors.push('درجة الحالة غير صالحة. اختر ممتازة أو جيدة جداً أو جيدة (conditionGrade)');
  }
  if (row.price?.trim()) {
    const price = Number(row.price);
    if (!Number.isFinite(price) || price <= 0) {
      errors.push('السعر غير صالح (price)');
    }
  }
  if (row.warrantyDays?.trim() && (!Number.isSafeInteger(Number(row.warrantyDays)) || Number(row.warrantyDays) < 1)) {
    errors.push('الضمان يجب أن يكون عدد أيام صحيحًا أكبر من صفر (warrantyDays)');
  }
  if (row.quantity && (!Number.isSafeInteger(Number(row.quantity)) || Number(row.quantity) < 1)) {
    errors.push('الكمية يجب أن تكون عددًا صحيحًا أكبر من صفر (quantity)');
  }
  if (row.id?.trim() && !/^[a-zA-Z0-9_\-]+$/.test(row.id.trim())) {
    errors.push('معرف القطعة غير صالح (id)');
  }
  return { isValid: errors.length === 0, errors };
}

// Convert an array of objects to CSV string
export function exportListingsToCsv(listings) {
  const headers = ['id', 'partName', 'partNumber', 'make', 'model', 'year', 'engineCC', 'category', 'subcategory', 'position', 'source', 'price', 'warrantyDays', 'quantity', 'photoUrl'];
  const escapeCsvValue = (val) => {
    if (val === undefined || val === null) return '';
    let str = String(val);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = [headers.join(',')];
  for (const item of listings) {
    const row = headers.map(header => {
      if (header === 'photoUrl') {
        return escapeCsvValue(item.photoUrls?.[0] || item.photoUrl || '');
      }
      if (header === 'engineCC') {
        return escapeCsvValue(item.engineCC ?? item.engine_cc ?? '');
      }
      return escapeCsvValue(item[header] ?? '');
    });
    rows.push(row.join(','));
  }
  return rows.join('\r\n');
}
