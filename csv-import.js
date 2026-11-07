export function parseCsv(text) {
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

export function parseImportRows(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('الملف فارغ أو لا يحتوي على صفوف صالحة.');
  const headers = rows[0].map(header => header.trim());
  if (headers.some(header => !header) || new Set(headers).size !== headers.length) {
    throw new Error('ملف CSV غير صالح: أسماء الأعمدة فارغة أو مكررة.');
  }
  return rows.slice(1).map((values, index) => {
    if (values.length > headers.length) {
      throw new Error(`ملف CSV غير صالح: يحتوي الصف ${index + 2} على أعمدة إضافية.`);
    }
    return Object.fromEntries(headers.map((header, i) => [header, (values[i] || '').trim()]));
  });
}

import { isValidCategory, isValidSubcategory } from './product-categories.js';

export function validateImportRow(row) {
  const errors = [];
  if (!row.partName?.trim()) errors.push('اسم القطعة مطلوب (partName)');
  if (!row.make?.trim()) errors.push('ماركة السيارة مطلوبة (make)');
  if (!row.model?.trim()) errors.push('موديل السيارة مطلوب (model)');
  if (!row.year?.trim()) errors.push('سنة الصنع مطلوبة (year)');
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
    const str = String(val);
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
