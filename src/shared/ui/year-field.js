// Year-field parsing/formatting shared by listing mappers, search and CSV
// import. Extracted from csv-import.js so supabase-client.js and
// parts-search.js do not pull the whole CSV importer into every page.

const ARABIC_DIGIT_MAP = Object.freeze({
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
});

export function toAsciiDigits(value) {
  return String(value ?? '').replace(/[٠-٩۰-۹]/g, ch => ARABIC_DIGIT_MAP[ch] || ch);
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
