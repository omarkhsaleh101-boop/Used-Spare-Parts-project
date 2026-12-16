import ExcelJS from 'exceljs';
import {
  MAX_CSV_IMPORT_ROWS,
  MAX_XLSX_FILE_BYTES
} from '../../limits-and-guards.js';
import { ALL_POSITION_OPTIONS, PRODUCT_CATEGORIES } from '../../product-categories.js';
import {
  getAllMakes,
  getPopularMakes,
  getOtherMakes,
  getVehicleYears
} from './vehicle-catalog.js';
import {
  CONDITION_GRADE_META,
  MANUFACTURER_COUNTRIES
} from './part-condition.js';
import {
  mapImportHeader,
  normalizeImportRowObject
} from '../../csv-import.js';
import { ENGINE_CC_OPTIONS } from '../data/engineDisplacements.js';

const DATA_SHEET_NAME = 'قائمة القطع';
const LOOKUP_SHEET_NAME = 'القوائم';
const GUIDE_SHEET_NAME = 'دليل الاستخدام';
const TEMPLATE_DATA_ROWS = MAX_CSV_IMPORT_ROWS; // 500 editable rows with dropdowns
const MAX_COLUMNS = 50;
const MAX_CELL_TEXT_LENGTH = 1000;

export const IMPORT_TEMPLATE_COLUMNS = Object.freeze([
  {
    key: 'partName',
    header: 'اسم القطعة *',
    required: true,
    width: 30,
    numFmt: '@',
    guide: 'اسم واضح للقطعة يظهر للمشتري (مطلوب). مثال: اسكترا كهرباء كاملة كورولا.'
  },
  {
    key: 'make',
    header: 'الماركة *',
    required: true,
    width: 20,
    numFmt: '@',
    dropdown: 'makes',
    guide: 'اختر ماركة السيارة من القائمة المنسدلة (مطلوب). مثال: تويوتا.'
  },
  {
    key: 'model',
    header: 'الموديل *',
    required: true,
    width: 32,
    numFmt: '@',
    dropdown: 'models',
    guide: 'اختر الموديل من القائمة المنسدلة بصيغة "الماركة | الموديل" (مطلوب). يمكنك ترك عمود الماركة وسيتعرف النظام عليها تلقائياً.'
  },
  {
    key: 'year',
    header: 'سنة الصنع *',
    required: true,
    width: 18,
    numFmt: '@',
    dropdown: 'years',
    allowCustom: true,
    guide: 'اختر سنة واحدة من القائمة المنسدلة أو اكتب نطاق سنوات مثل 2014-2019 (مطلوب).'
  },
  {
    key: 'engineCC',
    header: 'سعة المحرك (CC)',
    required: false,
    width: 20,
    numFmt: '@',
    dropdown: 'engineCCs',
    allowCustom: true,
    guide: 'اختياري: اختر سعة المحرك من القائمة (مثل 1600 CC أو 1500 CC تيربو أو جميع المحركات) أو اكتب مثل 1.6 أو 1600.'
  },
  {
    key: 'category',
    header: 'التصنيف',
    required: false,
    width: 24,
    numFmt: '@',
    dropdown: 'categories',
    guide: 'اختر التصنيف الرئيسي للقطعة من القائمة المنسدلة (10 تصنيفات رئيسية مثل: محرك وفتيس ونقل حركة، عفشة ودركسيون، فرامل).'
  },
  {
    key: 'subcategory',
    header: 'نوع القطعة',
    required: false,
    width: 34,
    numFmt: '@',
    dropdown: 'subcategories',
    guide: 'اختر نوع القطعة الدقيق من القائمة المنسدلة بصيغة "التصنيف | نوع القطعة".'
  },
  {
    key: 'position',
    header: 'الجهة / الموضع',
    required: false,
    width: 22,
    numFmt: '@',
    dropdown: 'positions',
    guide: 'مطلوب فقط للقطع ذات الاتجاه (مثل المساعد أو الباب أو الكشاف). اتركه فارغاً للقطع غير الاتجاهية مثل الاسكترا أو الدينامو.'
  },
  {
    key: 'partType',
    header: 'حالة القطعة',
    required: false,
    width: 24,
    numFmt: '@',
    dropdown: 'partTypes',
    guide: 'اختر "استيراد (مستعمل أصلي)" أو "جديد" من القائمة المنسدلة.'
  },
  {
    key: 'conditionGrade',
    header: 'درجة الحالة (للاستيراد)',
    required: false,
    width: 28,
    numFmt: '@',
    dropdown: 'conditionGrades',
    guide: 'للقطع المستوردة المستعملة: اختر ممتازة (كسر زيرو) أو جيدة جداً أو جيدة.'
  },
  {
    key: 'manufacturerCountry',
    header: 'بلد التصنيع (للجديد)',
    required: false,
    width: 22,
    numFmt: '@',
    dropdown: 'countries',
    allowCustom: true,
    guide: 'للقطع الجديدة فقط: اختر بلد التصنيع من القائمة المنسدلة أو اكتب البلد.'
  },
  {
    key: 'price',
    header: 'السعر (ج.م)',
    required: false,
    width: 15,
    numFmt: '#,##0',
    guide: 'اختياري: السعر بالجنيه المصري. اتركه فارغاً إذا كنت تفضل أن يتواصل المشتري معك.'
  },
  {
    key: 'warrantyDays',
    header: 'الضمان (أيام)',
    required: false,
    width: 15,
    numFmt: '0',
    dropdown: 'warrantyDays',
    allowCustom: true,
    guide: 'اختياري: اختر عدد أيام الضمان من القائمة (7 / 14 / 21 / 30 / 60 / 90) أو اكتب أي رقم.'
  },
  {
    key: 'quantity',
    header: 'الكمية',
    required: false,
    width: 12,
    numFmt: '0',
    dropdown: 'quantities',
    allowCustom: true,
    guide: 'اختياري: العدد المتاح بالمخزن (الافتراضي 1).'
  },
  {
    key: 'partNumber',
    header: 'الرقم التعريفي (اختياري)',
    required: false,
    width: 22,
    numFmt: '@',
    guide: 'اختياري: كود القطعة الأصلي (OEM) لتسهيل المطابقة والبحث.'
  },
  {
    key: 'source',
    header: 'المصدر / ملاحظات',
    required: false,
    width: 26,
    numFmt: '@',
    guide: 'اختياري: مثل وارد اليابان، خلع توكيل نظيف، أو ملاحظات إضافية.'
  },
  {
    key: 'photoUrl',
    header: 'رابط الصورة (اختياري)',
    required: false,
    width: 26,
    numFmt: '@',
    guide: 'اختياري: يمكنك تركه فارغاً وتصوير القطع مباشرة بالكاميرا من جدول المعاينة بعد الرفع.'
  }
]);

const PART_TYPE_OPTIONS = Object.freeze([
  'استيراد (مستعمل أصلي)',
  'جديد'
]);

const CONDITION_GRADE_OPTIONS = Object.freeze([
  CONDITION_GRADE_META.perfect.arLabel,
  CONDITION_GRADE_META.good.arLabel,
  CONDITION_GRADE_META.fair.arLabel
]);

const WARRANTY_DAY_OPTIONS = Object.freeze(['7', '14', '21', '30', '60', '90']);
const QUANTITY_OPTIONS = Object.freeze(['1', '2', '3', '4', '5', '10', '15', '20']);

function getOrderedMakesForDropdown() {
  const popular = getPopularMakes();
  const others = getOtherMakes('ar');
  const seen = new Set();
  const ordered = [];
  for (const make of [...popular, ...others, ...getAllMakes()]) {
    if (!make || seen.has(make.slug)) continue;
    seen.add(make.slug);
    ordered.push(make);
  }
  return ordered;
}

function buildLookupLists() {
  const orderedMakes = getOrderedMakesForDropdown();
  const makes = orderedMakes.map(m => m.ar);
  const models = [];
  for (const make of orderedMakes) {
    for (const model of make.models) {
      models.push(`${make.ar} | ${model.ar}`);
    }
  }
  const categories = Object.keys(PRODUCT_CATEGORIES);
  const subcategories = [];
  for (const category of categories) {
    for (const sub of PRODUCT_CATEGORIES[category] || []) {
      subcategories.push(`${category} | ${sub}`);
    }
  }
  const years = getVehicleYears();
  const engineCCs = ENGINE_CC_OPTIONS.map(opt => opt.ar);
  const countries = MANUFACTURER_COUNTRIES.map(c => c.ar);
  const positions = ALL_POSITION_OPTIONS.map(p => p.ar);

  return {
    makes,
    models,
    categories,
    subcategories,
    positions,
    years,
    engineCCs,
    partTypes: [...PART_TYPE_OPTIONS],
    conditionGrades: [...CONDITION_GRADE_OPTIONS],
    countries,
    warrantyDays: [...WARRANTY_DAY_OPTIONS],
    quantities: [...QUANTITY_OPTIONS]
  };
}

function colIndexToLetter(colIndex) {
  let num = colIndex;
  let letters = '';
  while (num > 0) {
    const rem = (num - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    num = Math.floor((num - 1) / 26);
  }
  return letters;
}

const SAMPLE_TEMPLATE_ROWS = Object.freeze([
  {
    partName: 'اسكترا كورولا 2014-2019 كهرباء كاملة',
    make: 'تويوتا',
    model: 'تويوتا | كورولا (2014-2019)',
    year: '2014-2019',
    engineCC: '1600 CC',
    category: 'عفشة ودركسيون',
    subcategory: 'عفشة ودركسيون | اسكترا',
    position: '',
    partType: 'استيراد (مستعمل أصلي)',
    conditionGrade: CONDITION_GRADE_META.perfect.arLabel,
    manufacturerCountry: '',
    price: 6900,
    warrantyDays: 14,
    quantity: 2,
    partNumber: '45510-02200',
    source: 'وارد اليابان - أصلي',
    photoUrl: ''
  },
  {
    partName: 'كباس تكييف كيا سيراتو 2015',
    make: 'كيا',
    model: 'كيا | سيراتو K3 (2014-2018)',
    year: '2015',
    engineCC: '1600 CC',
    category: 'تكييف',
    subcategory: 'تكييف | كباس تكييف',
    position: '',
    partType: 'استيراد (مستعمل أصلي)',
    conditionGrade: CONDITION_GRADE_META.good.arLabel,
    manufacturerCountry: '',
    price: 7400,
    warrantyDays: 14,
    quantity: 3,
    partNumber: '97701-A6000',
    source: 'استيراد كوري أصلي',
    photoUrl: ''
  },
  {
    partName: 'مساعد - طقم أمامي أصلي هيونداي إلنترا AD',
    make: 'هيونداي',
    model: 'هيونداي | إلنترا AD',
    year: '2019',
    engineCC: 'جميع المحركات',
    category: 'عفشة ودركسيون',
    subcategory: 'عفشة ودركسيون | مساعد',
    position: 'طقم أمامي',
    partType: 'جديد',
    conditionGrade: '',
    manufacturerCountry: 'كوريا الجنوبية',
    price: 5100,
    warrantyDays: 30,
    quantity: 2,
    partNumber: '54651-F2000',
    source: 'جديد أصلي بالكرتونة',
    photoUrl: ''
  }
]);

export async function buildSellerImportTemplateWorkbook() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'سوق الأصلي';
  workbook.created = new Date();
  workbook.modified = new Date();

  const lists = buildLookupLists();

  // 1. Primary editable sheet (RTL Arabic)
  const dataSheet = workbook.addWorksheet(DATA_SHEET_NAME, {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }]
  });

  dataSheet.columns = IMPORT_TEMPLATE_COLUMNS.map(col => ({
    header: col.header,
    key: col.key,
    width: col.width
  }));

  // Style Header Row
  const headerRow = dataSheet.getRow(1);
  headerRow.height = 30;
  IMPORT_TEMPLATE_COLUMNS.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: col.required ? 'FF065F46' : 'FF0F172A' }
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } }
    };
  });

  // Add 3 clean sample rows
  SAMPLE_TEMPLATE_ROWS.forEach((sample, idx) => {
    const row = dataSheet.addRow(sample);
    row.height = 24;
    const fillArgb = idx % 2 === 0 ? 'FFF8FAFC' : 'FFFFFFFF';
    IMPORT_TEMPLATE_COLUMNS.forEach((col, colIdx) => {
      const cell = row.getCell(colIdx + 1);
      cell.font = { name: 'Arial', size: 10.5, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col.numFmt === '#,##0' || col.numFmt === '0' ? 'center' : 'right'
      };
      if (col.numFmt) cell.numFmt = col.numFmt;
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };
    });
  });

  // Format columns for clean entry on empty rows
  IMPORT_TEMPLATE_COLUMNS.forEach((col, idx) => {
    const column = dataSheet.getColumn(idx + 1);
    if (col.numFmt) {
      column.numFmt = col.numFmt;
    }
  });

  // 2. Instructions Sheet (RTL Arabic)
  const guideSheet = workbook.addWorksheet(GUIDE_SHEET_NAME, {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }]
  });
  guideSheet.columns = [
    { header: 'العمود', key: 'header', width: 28 },
    { header: 'الإلزامية', key: 'required', width: 16 },
    { header: 'قائمة منسدلة؟', key: 'dropdown', width: 22 },
    { header: 'شرح التعبئة', key: 'guide', width: 72 }
  ];
  const guideHeader = guideSheet.getRow(1);
  guideHeader.height = 28;
  guideHeader.eachCell(cell => {
    cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  for (const col of IMPORT_TEMPLATE_COLUMNS) {
    const r = guideSheet.addRow({
      header: col.header,
      required: col.required ? 'مطلوب *' : 'اختياري',
      dropdown: col.dropdown
        ? (col.allowCustom ? 'قائمة منسدلة + كتابة حرة' : 'قائمة منسدلة')
        : 'كتابة مباشرة',
      guide: col.guide
    });
    r.height = 24;
    r.eachCell((cell, colNumber) => {
      cell.font = {
        name: 'Arial',
        size: 10.5,
        bold: colNumber === 1 || (colNumber === 2 && col.required),
        color: { argb: colNumber === 2 && col.required ? 'FF065F46' : 'FF1E293B' }
      };
      cell.alignment = { vertical: 'middle', horizontal: colNumber <= 3 ? 'center' : 'right', wrapText: true };
      cell.border = {
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };
    });
  }

  // 3. Hidden Lookup Lists Sheet (source for all Excel / Google Sheets Data Validation dropdowns)
  const lookupSheet = workbook.addWorksheet(LOOKUP_SHEET_NAME, {
    state: 'hidden',
    views: [{ rightToLeft: true }]
  });

  const lookupSpecs = [
    { key: 'makes', title: 'الماركات', values: lists.makes },
    { key: 'models', title: 'الموديلات', values: lists.models },
    { key: 'categories', title: 'التصنيفات', values: lists.categories },
    { key: 'subcategories', title: 'أنواع القطع', values: lists.subcategories },
    { key: 'positions', title: 'الجهة / الموضع', values: lists.positions },
    { key: 'years', title: 'سنوات الصنع', values: lists.years },
    { key: 'engineCCs', title: 'سعة المحرك', values: lists.engineCCs },
    { key: 'partTypes', title: 'حالة القطعة', values: lists.partTypes },
    { key: 'conditionGrades', title: 'درجة الحالة', values: lists.conditionGrades },
    { key: 'countries', title: 'بلد التصنيع', values: lists.countries },
    { key: 'warrantyDays', title: 'أيام الضمان', values: lists.warrantyDays },
    { key: 'quantities', title: 'الكمية', values: lists.quantities }
  ];

  const lookupRangeByKey = new Map();
  lookupSpecs.forEach((spec, idx) => {
    const colNum = idx + 1;
    const colLetter = colIndexToLetter(colNum);
    lookupSheet.getCell(1, colNum).value = spec.title;
    spec.values.forEach((val, rowOffset) => {
      lookupSheet.getCell(rowOffset + 2, colNum).value = val;
    });
    const endRow = Math.max(2, spec.values.length + 1);
    lookupRangeByKey.set(spec.key, `'${LOOKUP_SHEET_NAME}'!$${colLetter}$2:$${colLetter}$${endRow}`);
  });

  // Apply native Data Validation dropdown menus to rows 2..501 for every dropdown column
  const lastEditableRow = TEMPLATE_DATA_ROWS + 1;
  IMPORT_TEMPLATE_COLUMNS.forEach((col, colIdx) => {
    if (!col.dropdown) return;
    const formulaRange = lookupRangeByKey.get(col.dropdown);
    if (!formulaRange) return;
    const colLetter = colIndexToLetter(colIdx + 1);
    const validationRule = {
      type: 'list',
      allowBlank: !col.required,
      showInputMessage: true,
      promptTitle: col.header.replace(/\s*\*\s*$/, ''),
      prompt: col.allowCustom
        ? 'اختر من القائمة المنسدلة أو اكتب قيمة مخصصة.'
        : 'اختر قيمة من القائمة المنسدلة.',
      showErrorMessage: !col.allowCustom,
      errorStyle: col.allowCustom ? 'information' : 'warning',
      errorTitle: 'قيمة خارج القائمة',
      error: 'يفضل الاختيار من القائمة المنسدلة لضمان مطابقة السيارة أو القطعة.',
      formulae: [formulaRange]
    };
    for (let rowNum = 2; rowNum <= lastEditableRow; rowNum += 1) {
      dataSheet.getCell(`${colLetter}${rowNum}`).dataValidation = validationRule;
    }
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

function extractCellText(cell) {
  if (!cell || cell.value === null || cell.value === undefined) return '';
  const val = cell.value;
  if (typeof val === 'string') return val.trim().slice(0, MAX_CELL_TEXT_LENGTH);
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (val instanceof Date) return String(val.getUTCFullYear());
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) {
      return val.richText.map(part => String(part?.text || '')).join('').trim().slice(0, MAX_CELL_TEXT_LENGTH);
    }
    if (typeof val.text === 'string') {
      return val.text.trim().slice(0, MAX_CELL_TEXT_LENGTH);
    }
    if (typeof val.hyperlink === 'string') {
      return String(val.text || val.hyperlink).trim().slice(0, MAX_CELL_TEXT_LENGTH);
    }
    if ('result' in val && val.result !== null && val.result !== undefined) {
      if (typeof val.result === 'object' && 'error' in val.result) return '';
      return String(val.result).trim().slice(0, MAX_CELL_TEXT_LENGTH);
    }
  }
  return String(val).trim().slice(0, MAX_CELL_TEXT_LENGTH);
}

export async function parseImportWorkbookBuffer(
  buffer,
  { maxRows = MAX_CSV_IMPORT_ROWS, maxBytes = MAX_XLSX_FILE_BYTES } = {}
) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('ملف Excel فارغ أو غير صالح.');
  }
  if (buffer.length > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new Error(`حجم ملف Excel يتجاوز الحد الأقصى المسموح به (${maxMb} ميجابايت).`);
  }
  // Standard .xlsx files are ZIP archives starting with "PK" (0x50 0x4B)
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error('الملف المرفوع ليس ملف Excel (.xlsx) صالحاً.');
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new Error('تعذر قراءة ملف Excel (.xlsx). تأكد أن الملف غير تالف وغير محمي بكلمة مرور.');
  }

  const ignoredSheets = new Set([LOOKUP_SHEET_NAME, GUIDE_SHEET_NAME]);
  const worksheet =
    workbook.getWorksheet(DATA_SHEET_NAME) ||
    workbook.worksheets.find(ws => ws.state !== 'hidden' && ws.state !== 'veryHidden' && !ignoredSheets.has(ws.name)) ||
    workbook.worksheets[0];

  if (!worksheet) {
    throw new Error('ملف Excel لا يحتوي على أي ورقة عمل صالحة.');
  }

  const headerRow = worksheet.getRow(1);
  const columnLimit = Math.min(Math.max(headerRow.cellCount || 0, worksheet.columnCount || 0), MAX_COLUMNS);
  if (columnLimit === 0) {
    throw new Error('ملف Excel فارغ أو لا يحتوي على صف عناوين.');
  }

  const headerEntries = [];
  const seenHeaders = new Set();
  for (let colIdx = 1; colIdx <= columnLimit; colIdx += 1) {
    const rawText = extractCellText(headerRow.getCell(colIdx));
    if (!rawText) continue;
    const mapped = mapImportHeader(rawText);
    if (!mapped) continue;
    if (seenHeaders.has(mapped)) {
      throw new Error(`ملف Excel غير صالح: يوجد عمود مكرر (${rawText}).`);
    }
    seenHeaders.add(mapped);
    headerEntries.push({ colIdx, key: mapped });
  }

  if (headerEntries.length === 0) {
    throw new Error('ملف Excel غير صالح: صف العناوين فارغ.');
  }

  const parsedRows = [];
  const rowCount = worksheet.rowCount || 0;
  // Sparse-sheet guard: never iterate an unbounded row range (crafted sheets
  // can declare ~1M rows). Legit imports are capped at maxRows data rows, so
  // allow generous blank-row slack and reject anything beyond it up front.
  if (rowCount > maxRows + 1000) {
    throw new Error(`عدد الصفوف في ملف Excel يتجاوز الحد الأقصى المسموح به (${maxRows} صف لكل عملية استيراد).`);
  }
  if (workbook.worksheets.length > 10) {
    throw new Error('ملف Excel يحتوي على أوراق عمل كثيرة جداً.');
  }
  for (let rowIdx = 2; rowIdx <= rowCount; rowIdx += 1) {
    const row = worksheet.getRow(rowIdx);
    const rawObj = {};
    let hasAnyValue = false;

    for (const { colIdx, key } of headerEntries) {
      const value = extractCellText(row.getCell(colIdx));
      if (value !== '') hasAnyValue = true;
      rawObj[key] = value;
    }

    if (!hasAnyValue) continue;

    if (parsedRows.length >= maxRows) {
      throw new Error(`عدد الصفوف في ملف Excel يتجاوز الحد الأقصى المسموح به (${maxRows} صف لكل عملية استيراد).`);
    }

    parsedRows.push(normalizeImportRowObject(rawObj));
  }

  if (parsedRows.length === 0) {
    throw new Error('ملف Excel لا يحتوي على أي صفوف بيانات بعد صف العناوين.');
  }

  return parsedRows;
}
