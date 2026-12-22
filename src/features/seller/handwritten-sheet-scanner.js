// Handwritten Sheet Vision Scanner — Prompt, Schema, Egyptian Number Normalization,
// Bundle Pricing, Financial Reconciliation & Catalog Mapping for Souq Al-Asli

import {
  CATALOG_CATEGORIES,
  POSITION_PRESETS,
  POSITION_TYPES,
  getCategoryRecord,
  getPartPositionType,
  getPartRecord,
  normalizePositionValue,
  resolveLegacyCategoryAndPart
} from '../../shared/lib/product-categories.js';
import {
  extractEngineCCFromQuery,
  formatEngineCCLabel,
  normalizeEngineCC
} from '../../data/engineDisplacements.js';

export const SCAN_MODES = Object.freeze({
  SALES_ORDER: 'sales_order',
  INVENTORY: 'inventory'
});

export const PAYMENT_METHODS = Object.freeze([
  'cash',
  'instapay',
  'vodafone_cash',
  'credit',
  'other'
]);

export const PAYMENT_METHOD_LABELS_AR = Object.freeze({
  cash: 'نقدي (كاش)',
  instapay: 'إنستا باي (InstaPay)',
  vodafone_cash: 'فودافون كاش',
  credit: 'آجل / على الحساب',
  other: 'طريقة أخرى'
});

export const PAYMENT_METHOD_LABELS_EN = Object.freeze({
  cash: 'Cash',
  instapay: 'InstaPay',
  vodafone_cash: 'Vodafone Cash',
  credit: 'Credit / Deferred',
  other: 'Other'
});

export const VERIFY_UNIT_OR_TOTAL_REASON = 'Verify if price is per unit or total';

export const ALLOWED_SCAN_MIME_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif'
]);

export const MAX_SCAN_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB decoded image limit

const ARABIC_DIGIT_MAP = Object.freeze({
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
});

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function cleanOptionalString(val, maxLen = 600) {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

/**
 * Converts Arabic-Indic and Extended Arabic-Indic numerals (٠-٩ / ۰-۹)
 * and Arabic decimal/thousands marks into standard ASCII digits.
 */
export function normalizeArabicNumerals(input) {
  return String(input ?? '')
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGIT_MAP[ch] || ch)
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

/**
 * Normalizes Arabic-Indic numerals, currency suffixes, and Egyptian price shorthand
 * into a standard finite number (or null if unparseable).
 *
 * Examples:
 * - "٣٥٠٠ج" -> 3500
 * - "1.5 ألف" / "١.٥ الف" -> 1500
 * - "ألف ونص" / "الف ونصف" -> 1500
 * - "ألفين" -> 2000
 * - "ألفين ونص" -> 2500
 * - "3 آلاف" -> 3000
 * - "2.5k" -> 2500
 * - "نص ألف" -> 500
 * - "ألف و 250" -> 1250
 */
export function normalizeEgyptianNumericInput(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? round2(value) : null;
  }

  let s = normalizeArabicNumerals(value)
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه');

  if (!s) return null;

  // Strip common currency suffixes and noise words
  s = s
    .replace(/\b(?:egp|le|l\.e\.?)\b/gi, ' ')
    .replace(/(?:ج\.?\s*م\.?|جنيه|جم|ج)\b/g, ' ')
    .replace(/(\d)(?:ج\.?م\.?|جنيه|جم|ج)(?=\s|$|[^a-z\u0621-\u064a])/g, '$1 ')
    .replace(/[,_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return null;

  // Handle "2.5k" / "1.5 k"
  const kMatch = s.match(/^(-?\d+(?:\.\d+)?)\s*k$/i);
  if (kMatch) {
    const n = Number(kMatch[1]) * 1000;
    return Number.isFinite(n) ? round2(n) : null;
  }

  // Handle "1.5 الف" / "3 الاف" / "2 الف و 500" / "2 الف ونص"
  const numThousandMatch = s.match(/^(-?\d+(?:\.\d+)?)\s*(?:الف|الاف)(?:\s*و\s*(.+))?$/);
  if (numThousandMatch) {
    let total = Number(numThousandMatch[1]) * 1000;
    const tail = (numThousandMatch[2] || '').trim();
    if (tail) {
      if (/^(?:نص|نصف)$/.test(tail)) total += 500;
      else if (/^ربع$/.test(tail)) total += 250;
      else if (/^(?:الا\s*ربع)$/.test(tail)) total -= 250;
      else if (/^\d+(?:\.\d+)?$/.test(tail)) total += Number(tail);
    }
    return Number.isFinite(total) ? round2(total) : null;
  }

  // Handle "الفين" / "الفين ونص" / "الفين و 300"
  const twoThousandMatch = s.match(/^الفين(?:\s*و\s*(.+))?$/);
  if (twoThousandMatch) {
    let total = 2000;
    const tail = (twoThousandMatch[1] || '').trim();
    if (tail) {
      if (/^(?:نص|نصف)$/.test(tail)) total += 500;
      else if (/^ربع$/.test(tail)) total += 250;
      else if (/^\d+(?:\.\d+)?$/.test(tail)) total += Number(tail);
    }
    return round2(total);
  }

  // Handle "الف" / "الف ونص" / "الف وربع" / "الف و 250"
  const oneThousandMatch = s.match(/^الف(?:\s*و\s*(.+))?$/);
  if (oneThousandMatch) {
    let total = 1000;
    const tail = (oneThousandMatch[1] || '').trim();
    if (tail) {
      if (/^(?:نص|نصف)$/.test(tail)) total += 500;
      else if (/^ربع$/.test(tail)) total += 250;
      else if (/^\d+(?:\.\d+)?$/.test(tail)) total += Number(tail);
    }
    return round2(total);
  }

  // Handle "نص الف" / "ربع الف"
  if (/^(?:نص|نصف)\s*الف$/.test(s)) return 500;
  if (/^ربع\s*الف$/.test(s)) return 250;

  // Handle plain decimal or integer (even if wrapped in minor punctuation)
  const plainMatch = s.match(/^-?\d+(?:\.\d+)?$/);
  if (plainMatch) {
    const n = Number(plainMatch[0]);
    return Number.isFinite(n) ? round2(n) : null;
  }

  // Fallback: extract single standalone numeric token if no contradictory numbers exist
  const extracted = s.match(/-?\d+(?:\.\d+)?/g);
  if (extracted && extracted.length === 1) {
    const n = Number(extracted[0]);
    return Number.isFinite(n) ? round2(n) : null;
  }

  return null;
}

export function normalizePaymentMethod(value) {
  if (value === null || value === undefined || value === '') return null;
  const norm = normalizeArabicNumerals(value)
    .trim()
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه');
  if (!norm) return null;
  if (PAYMENT_METHODS.includes(norm)) return norm;
  if (/(?:cash|كاش|نقدي|نقدا|نقد)/.test(norm) && !/(?:فودافون|vodafone)/.test(norm)) return 'cash';
  if (/(?:instapay|insta\s*pay|انستا\s*باي|انستاباي)/.test(norm)) return 'instapay';
  if (/(?:vodafone|فودافون|محفظه|فودافون\s*كاش)/.test(norm)) return 'vodafone_cash';
  if (/(?:credit|اجل|شكك|على\s*الحساب|علي\s*الحساب|متبقي|دفعه\s*مؤجله)/.test(norm)) return 'credit';
  return 'other';
}

export function buildCatalogPromptReference() {
  const catLines = CATALOG_CATEGORIES.map((cat) => {
    const partsList = cat.parts
      .map((p) => `${p.id}:${p.name_ar}${p.position_type !== POSITION_TYPES.NONE ? `[pos:${p.position_type}]` : ''}`)
      .join(' | ');
    return `- ${cat.id} (${cat.name_ar}): ${partsList}`;
  }).join('\n');

  const posLines = Object.entries(POSITION_PRESETS)
    .map(([type, opts]) => `- ${type}: ${opts.map((o) => `${o.id}(${o.ar})`).join(', ')}`)
    .join('\n');

  return `CANONICAL 2-LEVEL CATALOG (category_id -> part_id:name_ar):\n${catLines}\n\nVALID POSITION SLUGS BY position_type:\n${posLines}`;
}

export function buildHandwrittenScanSystemInstruction(mode = SCAN_MODES.SALES_ORDER) {
  if (mode === SCAN_MODES.INVENTORY) {
    return [
      'You are an expert Egyptian automotive spare-parts handwriting OCR & catalog structuring specialist.',
      'Your task is to transcribe a handwritten spare-parts stock/inventory sheet (Arabic, English, or mixed) into strict JSON quickly and accurately.',
      'Rules:',
      '1. Convert all Arabic-Indic numerals (٠١٢٣٤٥٦٧٨٩) and Egyptian price shorthand (e.g., 1.5 ألف -> 1500, ٣٥٠٠ج -> 3500) into standard ASCII numbers. If no prices are written on the sheet, set unit_price: null and quantity: 1 (never invent prices).',
      '2. Multi-column & section headers: Sheets are often split into columns or sections (e.g., "عفشة :-" with right column "أمامية" and left column "خلفية"). Put section/column headings into ignored_headers (never as parts) and apply each column\'s position context (front/rear) to every item under it.',
      '3. Egyptian side shorthand: "(ش/ي)" or "(ي/ش)" means both Left & Right (use "front_set" under an أمامية column, "rear_set" under a خلفية column, or "pair" for left_right parts).',
      '4. Crossed-out text & arrows: Ignore crossed-out/strikethrough words and read only the replacement word (e.g., "عمود ~~اسكترا~~ دركسيون" -> "عمود دركسيون"). Follow arrows if they indicate a line belongs to another column.',
      '5. Map each spare part to the closest canonical category_id, part_id, part_name_ar, and valid position slug from the provided 2-level catalog. Never invent nonexistent IDs; use null if uncertain.',
      '6. Engine displacement (engine_cc): If the sheet header or any line mentions an engine capacity (e.g., "شورت بلوك لانسر ١٦٠٠" -> "1600", "موتور فيرنا 1500" -> "1500", "تيربو 1.4" / "1.4 TSI" -> "1400T", "1.5T" -> "1500T", "هايبرد" -> "hybrid", "كهرباء" -> "ev", "جميع المحركات" -> "all"), populate engine_cc with the canonical code (800, 1000, 1000T, 1200, 1200T, 1300, 1300T, 1400, 1400T, 1500, 1500T, 1600, 1600T, 1800, 1800T, 2000, 2000T, 2400, 2500, 2700, 2800, 3000+, hybrid, ev, all). Use null when not written.',
      '7. Preserve readable remarks (condition like استيراد/أصلي, defects, vehicle fitment) concisely in notes or sheet_notes. Flag hard-to-read lines with needs_review: true and a short review_reason.'
    ].join('\n');
  }

  return [
    'You are an expert Egyptian automotive spare-parts handwritten sales-order & invoice OCR specialist.',
    'Extract every single item, price, bundle, financial summary, payment term, and handwritten note from the sales order image into strict JSON.',
    '',
    'MANDATORY SALES ORDER EXTRACTION RULES:',
    '1. Normalize all numbers: Convert Arabic-Indic numerals (٠١٢٣٤٥٦٧٨٩) and Egyptian price shorthand (e.g., 1.5 ألف -> 1500, ٣٥٠٠ج -> 3500, ألفين -> 2000) into standard ASCII numbers.',
    '2. Unit price vs. line total: Extract quantity, unit_price, and line_total for each non-bundled line. If quantity > 1 and only one total price is written next to the line, populate line_total with that written price, compute unit_price = line_total / quantity, set needs_review: true, and set review_reason: "Verify if price is per unit or total".',
    '3. Grouped/bracketed bundle prices: If a bracket, brace, or grouping line combines multiple parts under one combined price, extract each part separately with unit_price: null, line_total: null, and assign them the same bundle_id (e.g. "bundle_1") referencing an entry in bundles ({ bundle_id, label, bundle_price }).',
    '4. Order financials & payment terms: Detect and extract written_total (إجمالي / المجموع), discount (خصم), paid_amount (مدفوع / عربون / وصل), remaining_balance (باقي / متبقي / آجل), and payment_method (cash | instapay | vodafone_cash | credit | other | null).',
    '5. Preserve all notes:',
    '   - Put part-specific remarks (condition like استيراد/أصلي, defects like بدون فيشة, or per-line car model) into each item\'s notes.',
    '   - Put bill-wide remarks (car make/model/year for the whole order, warranty/trial period like ضمان تجربة 3 أيام, pickup/delivery remarks, or any other readable text that is not a line item) into order_meta.vehicle_info, order_meta.warranty_terms, and order_meta.order_notes. Never silently drop readable handwritten notes.',
    '6. Put purely decorative shop letterhead/titles or column headings (e.g. محرك ومشتملاته، عفشة، أمامية، خلفية) that are not notes or items into ignored_headers.',
    '7. If the sheet is a list of parts without prices or customer details, still extract every part cleanly with unit_price: null, line_total: null, and bundles: [].',
    '8. Engine displacement (engine_cc): Whenever the bill header or a specific line mentions an engine capacity (e.g. "شورت بلوك لانسر ١٦٠٠" -> "1600", "موتور فيرنا 1500" -> "1500", "تيربو 1.4" -> "1400T", "هايبرد" -> "hybrid", "كهرباء" -> "ev"), set engine_cc to the canonical code; otherwise null.',
    '9. Map each item to the closest canonical category_id, part_id, part_name_ar, and position slug from the provided 2-level catalog (use null for category_id/part_id/position if unsure, and set needs_review: true).'
  ].join('\n');
}

export function buildHandwrittenScanUserPrompt(mode = SCAN_MODES.SALES_ORDER, { vehicleContext = '' } = {}) {
  const parts = [
    mode === SCAN_MODES.SALES_ORDER
      ? 'Analyze this handwritten spare-parts sales order / receipt image and return the complete structured JSON strictly matching the schema.'
      : 'Analyze this handwritten spare-parts stock/inventory sheet image and return the structured JSON strictly matching the schema.',
    buildCatalogPromptReference()
  ];
  const cleanVehicle = cleanOptionalString(vehicleContext, 160);
  if (cleanVehicle) {
    parts.push(`OPTIONAL SELLER VEHICLE CONTEXT (hint only if sheet omits car info): ${cleanVehicle}`);
  }
  return parts.join('\n\n');
}

export function buildHandwrittenScanResponseSchema(mode, Type) {
  if (!Type) {
    throw new Error('Gemini Type enum is required to build responseSchema');
  }

  if (mode === SCAN_MODES.INVENTORY) {
    return {
      type: Type.OBJECT,
      properties: {
        sheet_meta: {
          type: Type.OBJECT,
          properties: {
            vehicle_info: { type: Type.STRING, nullable: true },
            engine_cc: { type: Type.STRING, nullable: true },
            sheet_date: { type: Type.STRING, nullable: true },
            sheet_notes: { type: Type.STRING, nullable: true }
          }
        },
        ignored_headers: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              raw_text: { type: Type.STRING },
              category_id: { type: Type.STRING, nullable: true },
              part_id: { type: Type.STRING, nullable: true },
              part_name_ar: { type: Type.STRING },
              position: { type: Type.STRING, nullable: true },
              engine_cc: { type: Type.STRING, nullable: true },
              quantity: { type: Type.NUMBER },
              unit_price: { type: Type.NUMBER, nullable: true },
              notes: { type: Type.STRING, nullable: true },
              confidence: { type: Type.STRING, description: 'high, medium, or low' },
              needs_review: { type: Type.BOOLEAN },
              review_reason: { type: Type.STRING, nullable: true }
            },
            required: ['raw_text', 'part_name_ar', 'quantity']
          }
        }
      },
      required: ['items']
    };
  }

  return {
    type: Type.OBJECT,
    properties: {
      order_meta: {
        type: Type.OBJECT,
        properties: {
          receipt_number: { type: Type.STRING, nullable: true },
          order_date: { type: Type.STRING, nullable: true },
          customer_name: { type: Type.STRING, nullable: true },
          customer_phone: { type: Type.STRING, nullable: true },
          vehicle_info: { type: Type.STRING, nullable: true },
          engine_cc: { type: Type.STRING, nullable: true },
          payment_method: {
            type: Type.STRING,
            description: 'One of: cash, instapay, vodafone_cash, credit, other, or null',
            nullable: true
          },
          written_total: { type: Type.NUMBER, nullable: true },
          discount: { type: Type.NUMBER, nullable: true },
          paid_amount: { type: Type.NUMBER, nullable: true },
          remaining_balance: { type: Type.NUMBER, nullable: true },
          warranty_terms: { type: Type.STRING, nullable: true },
          order_notes: { type: Type.STRING, nullable: true }
        }
      },
      ignored_headers: {
        type: Type.ARRAY,
        items: { type: Type.STRING }
      },
      bundles: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            bundle_id: { type: Type.STRING },
            label: { type: Type.STRING },
            bundle_price: { type: Type.NUMBER }
          },
          required: ['bundle_id', 'label', 'bundle_price']
        }
      },
      items: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            raw_text: { type: Type.STRING },
            category_id: { type: Type.STRING, nullable: true },
            part_id: { type: Type.STRING, nullable: true },
            part_name_ar: { type: Type.STRING },
            position: { type: Type.STRING, nullable: true },
            engine_cc: { type: Type.STRING, nullable: true },
            quantity: { type: Type.NUMBER },
            unit_price: { type: Type.NUMBER, nullable: true },
            line_total: { type: Type.NUMBER, nullable: true },
            bundle_id: { type: Type.STRING, nullable: true },
            notes: { type: Type.STRING, nullable: true },
            confidence: { type: Type.STRING, description: 'high, medium, or low' },
            needs_review: { type: Type.BOOLEAN },
            review_reason: { type: Type.STRING, nullable: true }
          },
          required: ['raw_text', 'part_name_ar', 'quantity']
        }
      }
    },
    required: ['items']
  };
}

function resolveCatalogItemMapping(rawItem) {
  const rawCat = cleanOptionalString(rawItem?.category_id, 100) || '';
  const rawPart = cleanOptionalString(rawItem?.part_id, 100) || '';
  const rawNameAr = cleanOptionalString(rawItem?.part_name_ar, 180) || '';
  const rawText = cleanOptionalString(rawItem?.raw_text, 240) || '';
  const rawPos = cleanOptionalString(rawItem?.position, 60) || '';

  let partRec = getPartRecord(rawPart) || getPartRecord(rawNameAr) || null;
  let catRec = partRec ? getCategoryRecord(partRec.category_id) : (getCategoryRecord(rawCat) || null);

  if (!partRec && (rawCat || rawNameAr)) {
    const legacy = resolveLegacyCategoryAndPart(rawCat, rawNameAr || rawPart, rawPos);
    if (legacy.subcategory) {
      partRec = getPartRecord(legacy.subcategory, legacy.category) || null;
      catRec = partRec ? getCategoryRecord(partRec.category_id) : (legacy.category ? getCategoryRecord(legacy.category) : catRec);
    }
  }

  const posType = partRec ? partRec.position_type : (catRec && rawNameAr ? getPartPositionType(rawNameAr, catRec.name_ar) : POSITION_TYPES.NONE);
  let normalizedPos = null;
  if (rawPos && posType !== POSITION_TYPES.NONE) {
    normalizedPos = normalizePositionValue(rawPos, posType);
  } else if (rawPos && !partRec) {
    normalizedPos = normalizePositionValue(rawPos, '');
  }

  // Deterministic fallback for Egyptian "(ش/ي)" or "(ي/ش)" left/right pair shorthand when position was omitted
  const combinedText = `${rawText} ${rawNameAr}`;
  const hasPairShorthand = /(?:\(\s*(?:ش\s*[\/\\\-]\s*ي|ي\s*[\/\\\-]\s*ش)\s*\)|(?:^|\s)(?:ش\s*\/\s*ي|ي\s*\/\s*ش)(?:\s|$))/.test(combinedText);
  if (!normalizedPos && hasPairShorthand && posType !== POSITION_TYPES.NONE) {
    if (posType === POSITION_TYPES.LEFT_RIGHT) {
      normalizedPos = 'pair';
    } else if (posType === POSITION_TYPES.FOUR_CORNERS) {
      if (/امام|أمام/.test(combinedText)) normalizedPos = 'front_set';
      else if (/خلف/.test(combinedText)) normalizedPos = 'rear_set';
      else normalizedPos = 'full_set';
    }
  }

  return {
    category_id: catRec ? catRec.id : null,
    part_id: partRec ? partRec.id : null,
    part_name_ar: rawNameAr || partRec?.name_ar || rawText || 'قطعة غير محددة',
    position: normalizedPos
  };
}

function normalizeConfidence(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'high' || s === 'medium' || s === 'low') return s;
  return 'medium';
}

/**
 * Computes financial totals and detects discrepancies against handwritten totals / remaining balance.
 */
export function computeSalesOrderFinancials({ order_meta = {}, bundles = [], items = [] } = {}) {
  const safeBundles = Array.isArray(bundles) ? bundles : [];
  const safeItems = Array.isArray(items) ? items : [];
  const validBundleIds = new Set(safeBundles.map((b) => b?.bundle_id).filter(Boolean));

  let itemsSubtotal = 0;
  let missingPriceItemCount = 0;

  for (const item of safeItems) {
    const inBundle = Boolean(item?.bundle_id && validBundleIds.has(item.bundle_id));
    if (inBundle) continue;
    const qty = Math.max(1, Number(item?.quantity) || 1);
    const lineTotal = item?.line_total != null && Number.isFinite(Number(item.line_total))
      ? Number(item.line_total)
      : (item?.unit_price != null && Number.isFinite(Number(item.unit_price)) ? round2(Number(item.unit_price) * qty) : null);

    if (lineTotal !== null && lineTotal >= 0) {
      itemsSubtotal += lineTotal;
    } else {
      missingPriceItemCount += 1;
    }
  }

  let bundlesSubtotal = 0;
  for (const b of safeBundles) {
    const bp = Number(b?.bundle_price);
    if (Number.isFinite(bp) && bp >= 0) {
      bundlesSubtotal += bp;
    }
  }

  itemsSubtotal = round2(itemsSubtotal);
  bundlesSubtotal = round2(bundlesSubtotal);
  const subtotal = round2(itemsSubtotal + bundlesSubtotal);
  const discount = order_meta?.discount != null && Number.isFinite(Number(order_meta.discount))
    ? Math.max(0, round2(Number(order_meta.discount)))
    : 0;
  const computedTotal = round2(Math.max(0, subtotal - discount));

  const writtenTotal = order_meta?.written_total != null && Number.isFinite(Number(order_meta.written_total))
    ? round2(Number(order_meta.written_total))
    : null;
  const totalDifference = writtenTotal !== null ? round2(writtenTotal - computedTotal) : 0;
  const totalMismatch = writtenTotal !== null && Math.abs(totalDifference) > 0.01;

  const effectiveTotal = writtenTotal !== null ? writtenTotal : computedTotal;
  const paidAmount = order_meta?.paid_amount != null && Number.isFinite(Number(order_meta.paid_amount))
    ? Math.max(0, round2(Number(order_meta.paid_amount)))
    : null;
  const writtenRemaining = order_meta?.remaining_balance != null && Number.isFinite(Number(order_meta.remaining_balance))
    ? Math.max(0, round2(Number(order_meta.remaining_balance)))
    : null;
  const computedRemaining = paidAmount !== null
    ? round2(Math.max(0, effectiveTotal - paidAmount))
    : (writtenRemaining !== null ? writtenRemaining : null);
  const remainingDifference = (writtenRemaining !== null && computedRemaining !== null)
    ? round2(writtenRemaining - computedRemaining)
    : 0;
  const remainingMismatch = writtenRemaining !== null && computedRemaining !== null && Math.abs(remainingDifference) > 0.01;

  return {
    items_subtotal: itemsSubtotal,
    bundles_subtotal: bundlesSubtotal,
    subtotal,
    discount,
    computed_total: computedTotal,
    written_total: writtenTotal,
    total_difference: totalDifference,
    total_mismatch: totalMismatch,
    paid_amount: paidAmount,
    written_remaining: writtenRemaining,
    computed_remaining: computedRemaining,
    remaining_difference: remainingDifference,
    remaining_mismatch: remainingMismatch,
    missing_price_item_count: missingPriceItemCount
  };
}

/**
 * Deterministically validates, normalizes, and reconciles a raw AI sales_order payload.
 */
export function postProcessSalesOrderScanResult(raw = {}) {
  const srcMeta = (raw && typeof raw.order_meta === 'object' && raw.order_meta) ? raw.order_meta : {};
  const rawPhone = cleanOptionalString(srcMeta.customer_phone, 40);
  const normalizedPhone = rawPhone ? normalizeArabicNumerals(rawPhone).replace(/[^\d+\-\s]/g, '').trim() || rawPhone : null;
  const rawReceiptNo = cleanOptionalString(srcMeta.receipt_number, 60);
  const normalizedReceiptNo = rawReceiptNo ? normalizeArabicNumerals(rawReceiptNo) : null;
  const rawOrderDate = cleanOptionalString(srcMeta.order_date, 60);
  const normalizedOrderDate = rawOrderDate ? normalizeArabicNumerals(rawOrderDate) : null;

  const vehicleInfoClean = cleanOptionalString(srcMeta.vehicle_info, 180);
  const orderEngineCC =
    normalizeEngineCC(srcMeta.engine_cc) ||
    extractEngineCCFromQuery(vehicleInfoClean || '')?.engineCC ||
    null;

  const order_meta = {
    receipt_number: normalizedReceiptNo,
    order_date: normalizedOrderDate,
    customer_name: cleanOptionalString(srcMeta.customer_name, 140),
    customer_phone: normalizedPhone,
    vehicle_info: vehicleInfoClean,
    engine_cc: orderEngineCC,
    payment_method: normalizePaymentMethod(srcMeta.payment_method),
    written_total: normalizeEgyptianNumericInput(srcMeta.written_total),
    discount: normalizeEgyptianNumericInput(srcMeta.discount),
    paid_amount: normalizeEgyptianNumericInput(srcMeta.paid_amount),
    remaining_balance: normalizeEgyptianNumericInput(srcMeta.remaining_balance),
    warranty_terms: cleanOptionalString(srcMeta.warranty_terms, 300),
    order_notes: cleanOptionalString(srcMeta.order_notes, 1000)
  };

  const ignored_headers = [...new Set(
    (Array.isArray(raw?.ignored_headers) ? raw.ignored_headers : [])
      .map((h) => cleanOptionalString(h, 200))
      .filter(Boolean)
  )];

  const bundles = [];
  const bundleIds = new Set();
  const rawBundles = Array.isArray(raw?.bundles) ? raw.bundles : [];
  for (let i = 0; i < rawBundles.length; i += 1) {
    const b = rawBundles[i];
    if (!b || typeof b !== 'object') continue;
    const bundlePrice = normalizeEgyptianNumericInput(b.bundle_price);
    if (bundlePrice === null || bundlePrice < 0) continue;
    let bundleId = cleanOptionalString(b.bundle_id, 60) || `bundle_${i + 1}`;
    if (bundleIds.has(bundleId)) {
      bundleId = `${bundleId}_${i + 1}`;
    }
    bundleIds.add(bundleId);
    bundles.push({
      bundle_id: bundleId,
      label: cleanOptionalString(b.label, 180) || `مجموعة قطع ${bundles.length + 1}`,
      bundle_price: bundlePrice
    });
  }

  const rawItems = Array.isArray(raw?.items) ? raw.items : [];
  const items = [];
  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const mapped = resolveCatalogItemMapping(rawItem);
    const rawQty = normalizeEgyptianNumericInput(rawItem.quantity);
    const quantity = rawQty !== null && rawQty > 0 ? Math.max(1, Math.round(rawQty)) : 1;

    const requestedBundleId = cleanOptionalString(rawItem.bundle_id, 60);
    const bundle_id = requestedBundleId && bundleIds.has(requestedBundleId) ? requestedBundleId : null;

    let unit_price = normalizeEgyptianNumericInput(rawItem.unit_price);
    let line_total = normalizeEgyptianNumericInput(rawItem.line_total);
    let needs_review = Boolean(rawItem.needs_review);
    let review_reason = cleanOptionalString(rawItem.review_reason, 240);
    const confidence = normalizeConfidence(rawItem.confidence);

    if (bundle_id) {
      // Rule 3: Bracketed bundle items keep unit_price: null & line_total: null
      unit_price = null;
      line_total = null;
    } else if (quantity > 1) {
      // Rule 2: Unit price vs line total disambiguation
      if (line_total !== null && unit_price === null) {
        unit_price = round2(line_total / quantity);
        needs_review = true;
        review_reason = review_reason || VERIFY_UNIT_OR_TOTAL_REASON;
      } else if (unit_price !== null && line_total === null) {
        line_total = round2(unit_price * quantity);
      } else if (unit_price !== null && line_total !== null) {
        const expected = round2(unit_price * quantity);
        if (Math.abs(expected - line_total) > 0.05) {
          needs_review = true;
          review_reason = review_reason || VERIFY_UNIT_OR_TOTAL_REASON;
        }
      }
    } else {
      if (unit_price !== null && line_total === null) {
        line_total = unit_price;
      } else if (line_total !== null && unit_price === null) {
        unit_price = line_total;
      }
    }

    if (confidence === 'low' && !needs_review) {
      needs_review = true;
      review_reason = review_reason || 'Low OCR confidence — please verify handwriting';
    }

    const itemNotes = cleanOptionalString(rawItem.notes, 300);
    const itemRawText = cleanOptionalString(rawItem.raw_text, 240) || mapped.part_name_ar;
    const itemEngineCC =
      normalizeEngineCC(rawItem.engine_cc) ||
      extractEngineCCFromQuery(`${itemRawText} ${itemNotes || ''}`)?.engineCC ||
      orderEngineCC ||
      null;

    items.push({
      raw_text: itemRawText,
      category_id: mapped.category_id,
      part_id: mapped.part_id,
      part_name_ar: mapped.part_name_ar,
      position: mapped.position,
      engine_cc: itemEngineCC,
      quantity,
      unit_price,
      line_total,
      bundle_id,
      notes: itemNotes,
      confidence,
      needs_review,
      review_reason
    });
  }

  // If paid_amount was present and remaining_balance wasn't explicitly written, keep remaining_balance as null
  // (computed_financials provides computed_remaining without fabricating handwritten values).
  const computed_financials = computeSalesOrderFinancials({ order_meta, bundles, items });

  return {
    mode: SCAN_MODES.SALES_ORDER,
    order_meta,
    ignored_headers,
    bundles,
    items,
    computed_financials
  };
}

export function postProcessInventoryScanResult(raw = {}) {
  const srcMeta = (raw && typeof raw.sheet_meta === 'object' && raw.sheet_meta) ? raw.sheet_meta : {};
  const vehicleInfoClean = cleanOptionalString(srcMeta.vehicle_info, 180);
  const sheetEngineCC =
    normalizeEngineCC(srcMeta.engine_cc) ||
    extractEngineCCFromQuery(vehicleInfoClean || '')?.engineCC ||
    null;
  const sheet_meta = {
    vehicle_info: vehicleInfoClean,
    engine_cc: sheetEngineCC,
    sheet_date: cleanOptionalString(srcMeta.sheet_date ? normalizeArabicNumerals(srcMeta.sheet_date) : null, 60),
    sheet_notes: cleanOptionalString(srcMeta.sheet_notes, 1000)
  };
  const ignored_headers = [...new Set(
    (Array.isArray(raw?.ignored_headers) ? raw.ignored_headers : [])
      .map((h) => cleanOptionalString(h, 200))
      .filter(Boolean)
  )];
  const items = [];
  for (const rawItem of (Array.isArray(raw?.items) ? raw.items : [])) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const mapped = resolveCatalogItemMapping(rawItem);
    const rawQty = normalizeEgyptianNumericInput(rawItem.quantity);
    const quantity = rawQty !== null && rawQty > 0 ? Math.max(1, Math.round(rawQty)) : 1;
    const unit_price = normalizeEgyptianNumericInput(rawItem.unit_price);
    const confidence = normalizeConfidence(rawItem.confidence);
    const itemNotes = cleanOptionalString(rawItem.notes, 300);
    const itemRawText = cleanOptionalString(rawItem.raw_text, 240) || mapped.part_name_ar;
    const itemEngineCC =
      normalizeEngineCC(rawItem.engine_cc) ||
      extractEngineCCFromQuery(`${itemRawText} ${itemNotes || ''}`)?.engineCC ||
      sheetEngineCC ||
      null;
    items.push({
      raw_text: itemRawText,
      category_id: mapped.category_id,
      part_id: mapped.part_id,
      part_name_ar: mapped.part_name_ar,
      position: mapped.position,
      engine_cc: itemEngineCC,
      quantity,
      unit_price,
      notes: itemNotes,
      confidence,
      needs_review: Boolean(rawItem.needs_review) || confidence === 'low',
      review_reason: cleanOptionalString(rawItem.review_reason, 240)
    });
  }
  return {
    mode: SCAN_MODES.INVENTORY,
    sheet_meta,
    ignored_headers,
    items
  };
}

/**
 * Formats a clean Arabic summary string for copying/sharing via WhatsApp or printing.
 */
export function buildSalesOrderSummaryText(data) {
  const meta = data?.order_meta || {};
  const bundles = Array.isArray(data?.bundles) ? data.bundles : [];
  const items = Array.isArray(data?.items) ? data.items : [];
  const fin = computeSalesOrderFinancials({ order_meta: meta, bundles, items });
  const bundleMap = new Map(bundles.map((b) => [b.bundle_id, b]));

  const lines = ['فاتورة مبيعات - سوق الأصلي'];
  if (meta.receipt_number) lines.push(`رقم الفاتورة: ${meta.receipt_number}`);
  if (meta.order_date) lines.push(`التاريخ: ${meta.order_date}`);
  if (meta.customer_name) lines.push(`العميل: ${meta.customer_name}`);
  if (meta.customer_phone) lines.push(`الهاتف: ${meta.customer_phone}`);
  if (meta.vehicle_info) lines.push(`السيارة: ${meta.vehicle_info}`);
  if (meta.engine_cc && meta.engine_cc !== 'all') {
    lines.push(`سعة المحرك: ${formatEngineCCLabel(meta.engine_cc, 'ar')}`);
  }
  lines.push('---');

  const unbundled = items.filter((it) => !it.bundle_id || !bundleMap.has(it.bundle_id));
  for (const it of unbundled) {
    const qtyLabel = it.quantity > 1 ? ` × ${it.quantity}` : '';
    const ccLabel = it.engine_cc && it.engine_cc !== 'all' ? ` (${formatEngineCCLabel(it.engine_cc, 'ar')})` : '';
    const priceLabel = it.line_total != null ? ` — ${Number(it.line_total).toLocaleString()} ج.م` : ' — (بدون سعر)';
    const noteLabel = it.notes ? ` [${it.notes}]` : '';
    lines.push(`• ${it.part_name_ar}${ccLabel}${qtyLabel}${priceLabel}${noteLabel}`);
  }

  for (const b of bundles) {
    const members = items.filter((it) => it.bundle_id === b.bundle_id);
    const memberNames = members.map((m) => `${m.part_name_ar}${m.quantity > 1 ? ` ×${m.quantity}` : ''}${m.notes ? ` (${m.notes})` : ''}`).join(' + ');
    lines.push(`• باقة (${b.label}): ${memberNames || 'قطع مجمعة'} — ${Number(b.bundle_price).toLocaleString()} ج.م`);
  }

  lines.push('---');
  lines.push(`المجموع الفرعي: ${fin.subtotal.toLocaleString()} ج.م`);
  if (fin.discount > 0) lines.push(`الخصم: -${fin.discount.toLocaleString()} ج.م`);
  lines.push(`الإجمالي المحسوب: ${fin.computed_total.toLocaleString()} ج.م`);
  if (fin.written_total !== null && fin.total_mismatch) {
    lines.push(`الإجمالي المكتوب بالورقة: ${fin.written_total.toLocaleString()} ج.م (فرق: ${fin.total_difference > 0 ? '+' : ''}${fin.total_difference.toLocaleString()} ج.م)`);
  }
  if (fin.paid_amount !== null) lines.push(`المدفوع / العربون: ${fin.paid_amount.toLocaleString()} ج.م`);
  if (meta.remaining_balance !== null && meta.remaining_balance !== undefined) {
    lines.push(`المتبقي: ${Number(meta.remaining_balance).toLocaleString()} ج.م`);
  } else if (fin.computed_remaining !== null) {
    lines.push(`المتبقي المحسوب: ${fin.computed_remaining.toLocaleString()} ج.م`);
  }
  if (meta.payment_method) {
    lines.push(`طريقة الدفع: ${PAYMENT_METHOD_LABELS_AR[meta.payment_method] || meta.payment_method}`);
  }
  if (meta.warranty_terms) lines.push(`الضمان: ${meta.warranty_terms}`);
  if (meta.order_notes) lines.push(`ملاحظات الفاتورة: ${meta.order_notes}`);

  return lines.join('\n');
}
