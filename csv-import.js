import { assertCsvTextSize, MAX_CSV_IMPORT_ROWS } from './limits-and-guards.js';
import {
  getVehicleBucketKey,
  matchesVehicleMake,
  matchesVehicleModel,
  resolveCanonicalVehicle
} from './src/lib/vehicle-catalog.js';

export function parseCsv(text) {
  assertCsvTextSize(text);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;
  const input = text.replace(/^\uFEFF/, '');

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
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(field);
      field = '';
      closedQuote = false;
      if (char !== ',') {
        if (char === '\r' && input[i + 1] === '\n') i++;
        if (row.some(value => value.trim() !== '')) rows.push(row);
        row = [];
      }
    } else if (closedQuote && (char === ' ' || char === '\t')) {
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
  const rawMake = String(row.make ?? '').trim();
  const rawModel = String(row.model ?? '').trim();
  const rawYear = String(row.year ?? '').trim();
  if (!rawMake && !rawModel) return row;

  const resolved = resolveCanonicalVehicle(rawMake, rawModel, {
    year: rawYear,
    inferGenerationFromYear: true
  });

  return {
    ...row,
    ...(rawMake ? { make: resolved.makeEntry ? resolved.makeSlug : rawMake } : {}),
    ...(rawModel ? { model: (resolved.modelEntry || resolved.legacyFamily) ? resolved.modelSlug : rawModel } : {})
  };
}

export function parseImportRows(text, { maxRows = MAX_CSV_IMPORT_ROWS } = {}) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('الملف فارغ أو لا يحتوي على صفوف صالحة.');
  const dataRows = rows.slice(1);
  if (dataRows.length > maxRows) {
    throw new Error(`عدد الصفوف في ملف CSV يتجاوز الحد الأقصى المسموح به (${maxRows} صف لكل عملية استيراد).`);
  }
  const headers = rows[0].map(header => header.trim());
  if (headers.some(header => !header) || new Set(headers).size !== headers.length) {
    throw new Error('ملف CSV غير صالح: أسماء الأعمدة فارغة أو مكررة.');
  }
  return dataRows.map((values, index) => {
    if (values.length > headers.length) {
      throw new Error(`ملف CSV غير صالح: يحتوي الصف ${index + 2} على أعمدة إضافية.`);
    }
    const rawRow = Object.fromEntries(headers.map((header, i) => [header, (values[i] || '').trim()]));
    return normalizeImportVehicleFields(rawRow);
  });
}

import { isValidCategory, isValidSubcategory } from './product-categories.js';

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
  const raw = String(yearStr ?? '').trim();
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

  // Fallback for very fragmented non-consecutive selections that still exceed maxLength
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
    // Two different specific generations within the same legacy family (e.g. corolla_e120 vs corolla_e170) shouldn't cross-match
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
  if (row.category?.trim() && !isValidCategory(row.category.trim())) {
    errors.push('تصنيف القطعة غير صالح (category)');
  }
  if (row.subcategory?.trim()) {
    if (!row.category?.trim() || !isValidSubcategory(row.category.trim(), row.subcategory.trim())) {
      errors.push('نوع القطعة غير متوافق مع التصنيف (subcategory)');
    }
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
  const headers = ['id', 'partName', 'partNumber', 'make', 'model', 'year', 'category', 'subcategory', 'source', 'price', 'warrantyDays', 'quantity', 'photoUrl'];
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
      return escapeCsvValue(item[header] ?? '');
    });
    rows.push(row.join(','));
  }
  return rows.join('\r\n');
}
