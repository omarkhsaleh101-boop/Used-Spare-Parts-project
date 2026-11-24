import { assertCsvTextSize, MAX_CSV_IMPORT_ROWS } from './limits-and-guards.js';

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
    return Object.fromEntries(headers.map((header, i) => [header, (values[i] || '').trim()]));
  });
}

import { isValidCategory, isValidSubcategory } from './product-categories.js';

export function isValidYearValue(yearNum) {
  return Number.isInteger(yearNum) && yearNum >= 1900 && yearNum <= 2099;
}

const yearParseCache = new Map();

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
    yearParseCache.set(raw, result);
    return result;
  }

  // Check if comma, semicolon, or slash separated years e.g. "2014, 2015, 2016" or "2014/2015"
  const parts = raw.split(/[,;/]+/).map(p => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    const years = [];
    for (const part of parts) {
      if (!/^\d{4}$/.test(part) || !isValidYearValue(parseInt(part, 10))) {
        result = { isValid: false, years: [], error: 'سنوات الصنع يجب أن تتكون من 4 أرقام لكل عام (year)' };
        yearParseCache.set(raw, result);
        return result;
      }
      years.push(part);
    }
    result = { isValid: true, years: [...new Set(years)], formatted: parts.join(', ') };
    yearParseCache.set(raw, result);
    return result;
  }

  // Check single 4-digit year
  if (/^\d{4}$/.test(raw) && isValidYearValue(parseInt(raw, 10))) {
    result = { isValid: true, years: [raw], formatted: raw };
    yearParseCache.set(raw, result);
    return result;
  }

  result = { isValid: false, years: [], error: 'سنة الصنع غير صالحة. استخدم عامًا (مثل 2016) أو نطاقًا (مثل 2014-2019) أو قائمة سنوات (year)' };
  yearParseCache.set(raw, result);
  return result;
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

export function findMatchingStockListing(stockListings, targetPart) {
  if (!Array.isArray(stockListings) || !targetPart) return null;

  const norm = val => String(val ?? '').trim().toLowerCase();
  const tMake = norm(targetPart.make);
  const tModel = norm(targetPart.model);
  const tYearRaw = norm(targetPart.year);
  const tPartName = norm(targetPart.partName);
  const tCategory = norm(targetPart.category);
  const tSubcategory = norm(targetPart.subcategory);

  if (!tMake || !tModel || (!tPartName && !tSubcategory)) return null;

  const tYearParsed = parseYearField(targetPart.year);

  const candidates = [];

  for (const item of stockListings) {
    if (!item) continue;
    const numPrice = Number(item.price);
    const hasPrice = Number.isFinite(numPrice) && numPrice > 0;
    const partNumber = String(item.partNumber ?? '').trim();
    const hasPartNumber = partNumber !== '';

    if (!hasPrice && !hasPartNumber) continue;

    if (norm(item.make) !== tMake || norm(item.model) !== tModel) continue;

    const iYearRaw = norm(item.year);
    const iYearParsed = parseYearField(item.year);
    const exactYearMatch = (tYearRaw && iYearRaw === tYearRaw) || (
      tYearParsed.isValid &&
      iYearParsed.isValid &&
      tYearParsed.years.length === iYearParsed.years.length &&
      tYearParsed.years.every((y, idx) => y === iYearParsed.years[idx])
    );
    const overlappingYearMatch = !exactYearMatch && (
      tYearParsed.isValid &&
      iYearParsed.isValid &&
      tYearParsed.years.some(y => iYearParsed.years.includes(y))
    );

    if (!exactYearMatch && !overlappingYearMatch) continue;

    const iPartName = norm(item.partName);
    const iCategory = norm(item.category);
    const iSubcategory = norm(item.subcategory);

    const exactNameMatch = Boolean(
      tPartName &&
      iPartName === tPartName &&
      (!tCategory || !iCategory || iCategory === tCategory) &&
      (!tSubcategory || !iSubcategory || iSubcategory === tSubcategory)
    );
    const exactSubcategoryMatch = Boolean(
      tSubcategory &&
      iSubcategory === tSubcategory &&
      (!tCategory || !iCategory || iCategory === tCategory)
    );

    if (!exactNameMatch && !exactSubcategoryMatch) continue;

    const baseScore = (exactYearMatch ? 20 : 10) + (exactNameMatch && exactSubcategoryMatch ? 8 : exactNameMatch ? 6 : 4);
    const score = baseScore + (hasPrice ? 2 : 0) + (hasPartNumber ? 1 : 0);
    const timestamp = String(item.updatedAt || item.createdAt || '');

    candidates.push({
      item,
      score,
      baseScore,
      timestamp,
      price: hasPrice ? numPrice : null,
      partNumber: hasPartNumber ? partNumber : ''
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.timestamp.localeCompare(a.timestamp);
  });

  const best = candidates[0];
  let resolvedPrice = best.price;
  let resolvedPartNumber = best.partNumber;

  for (const cand of candidates) {
    if ( resolvedPrice === null && cand.price !== null) resolvedPrice = cand.price;
    if (!resolvedPartNumber && cand.partNumber) resolvedPartNumber = cand.partNumber;
    if (resolvedPrice !== null && resolvedPartNumber) break;
  }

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
