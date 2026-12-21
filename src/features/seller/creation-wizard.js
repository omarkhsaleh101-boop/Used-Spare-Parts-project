// Step-by-step seller product creation wizard: pure logic (no DOM), so the
// page glue stays thin and this stays unit-testable.

export const WIZARD_STEPS = [
  { id: 1, key: 'photos', labelAr: 'الصور', labelEn: 'Photos' },
  { id: 2, key: 'car', labelAr: 'العربية', labelEn: 'Car' },
  { id: 3, key: 'part', labelAr: 'القطعة', labelEn: 'Part' },
  { id: 4, key: 'price', labelAr: 'السعر والضمان', labelEn: 'Price & warranty' },
];

export const WIZARD_DRAFT_KEY = 'seller-creation-wizard-draft';
export const WIZARD_LAST_CAR_KEY = 'seller-creation-last-car';
export const WIZARD_CLONE_KEY = 'seller-creation-clone-prefill';

export function clampStep(step) {
  const n = Number(step);
  if (!Number.isFinite(n)) return 1;
  return Math.min(WIZARD_STEPS.length, Math.max(1, Math.trunc(n)));
}

export function canJumpToStep(target, maxReachedStep) {
  return clampStep(target) <= clampStep(maxReachedStep);
}

const s = (v) => String(v ?? '').trim();

// Returns { ok:true } or { ok:false, field, messageAr, messageEn } where
// `field` is the element id to focus.
export function validateWizardStep(step, values = {}) {
  const fail = (field, messageAr, messageEn) => ({ ok: false, field, messageAr, messageEn });
  switch (clampStep(step)) {
    case 1:
      // Photos first (while the part is in hand) but still optional,
      // exactly as before the wizard.
      return { ok: true };
    case 2:
      if (!s(values.make)) return fail('create-make', 'اختار ماركة العربية الأول.', 'Choose the car make first.');
      if (!s(values.model)) return fail('create-model', 'اختار موديل العربية.', 'Choose the car model.');
      if (!s(values.year)) return fail('create-year', 'اختار سنة الصنع.', 'Choose the year.');
      return { ok: true };
    case 3:
      if (!s(values.category)) return fail('create-category', 'اختار التصنيف الرئيسي للقطعة.', 'Choose the main category.');
      if (!s(values.subcategory)) return fail('create-subcategory', 'اختار اسم القطعة.', 'Choose the part name.');
      if (values.isOtherPart && !s(values.customPartName)) {
        return fail('create-custom-part-name', 'اكتب اسم القطعة المخصص.', 'Write the custom part name.');
      }
      if (values.positionRequired && !s(values.position)) {
        return fail('create-position-pills', 'اختار جهة / موضع القطعة.', 'Choose the part side / position.');
      }
      if (values.countryRequired && !s(values.manufacturerCountry)) {
        return fail('create-manufacturer-country', 'اختار بلد تصنيع القطعة الجديدة.', 'Choose the country of manufacture.');
      }
      return { ok: true };
    case 4: {
      const warranty = Number(values.warrantyDays);
      if (!Number.isInteger(warranty) || warranty < 1 || warranty > 365) {
        return fail('create-warranty-days', 'مدة الضمان لازم تكون من 1 إلى 365 يوم.', 'Warranty must be between 1 and 365 days.');
      }
      if (s(values.price) !== '' && !(Number(values.price) > 0 && Number(values.price) <= 100000000)) {
        return fail('create-price', 'السعر لازم يكون أكبر من صفر أو سيبه فاضي.', 'Price must be greater than zero, or leave it empty.');
      }
      if (values.trackInventory && !(Number.isInteger(Number(values.quantity)) && Number(values.quantity) >= 1)) {
        return fail('create-quantity', 'عدد القطع لازم يكون 1 أو أكتر.', 'Quantity must be 1 or more.');
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

export function buildAutoTitle({ make = '', model = '', year = '', part = '', side = '' } = {}) {
  return [s(part), s(side), s(make), s(model), s(year)].filter(Boolean).join(' ');
}

const DRAFT_FIELDS = [
  'make', 'model', 'year', 'engineCC', 'category', 'subcategory', 'customPartName',
  'position', 'partName', 'partNameManuallyEdited', 'tradePrice', 'source',
  'partType', 'conditionGrade', 'manufacturerCountry', 'manufacturerCountryCustom',
  'price', 'warrantyDays', 'quantity', 'halfCutComponents', 'step',
];

export function serializeDraft(values = {}) {
  const draft = {};
  for (const field of DRAFT_FIELDS) {
    const v = values[field];
    if (v === undefined || v === null) continue;
    // Never persist file objects / blobs.
    if (typeof v === 'object' && !Array.isArray(v)) continue;
    draft[field] = Array.isArray(v) ? v.map((x) => String(x)) : v;
  }
  return JSON.stringify(draft);
}

export function parseDraft(json) {
  try {
    const parsed = JSON.parse(String(json || ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const draft = {};
    for (const field of DRAFT_FIELDS) {
      if (parsed[field] !== undefined) draft[field] = parsed[field];
    }
    return Object.keys(draft).length ? draft : null;
  } catch {
    return null;
  }
}

export function serializeLastCar({ make = '', model = '', year = '', engineCC = '' } = {}) {
  if (!s(make) || !s(model)) return '';
  return JSON.stringify({ make: s(make), model: s(model), year: s(year), engineCC: s(engineCC) });
}

export function parseLastCar(json) {
  try {
    const parsed = JSON.parse(String(json || ''));
    if (!parsed || !s(parsed.make) || !s(parsed.model)) return null;
    return { make: s(parsed.make), model: s(parsed.model), year: s(parsed.year), engineCC: s(parsed.engineCC) };
  } catch {
    return null;
  }
}

// Clone ("كرر الإعلان"): prefill values for a NEW listing copied from an
// existing one. Deliberately strips id/status/photos/stock — quantity
// resets to 1 and the seller adds fresh photos of the actual part.
export function buildClonePrefill(listing = {}) {
  return {
    make: s(listing.make),
    model: s(listing.model),
    year: s(listing.year),
    engineCC: s(listing.engineCC) || 'all',
    category: s(listing.category),
    subcategory: s(listing.subcategory),
    customPartName: '',
    position: s(listing.position),
    partName: s(listing.partName),
    partNameManuallyEdited: Boolean(s(listing.partName)),
    tradePrice: listing.tradePrice ?? '',
    source: s(listing.source),
    partType: s(listing.partType) || 'used',
    conditionGrade: s(listing.conditionGrade) || 'good',
    manufacturerCountry: s(listing.manufacturerCountry),
    manufacturerCountryCustom: '',
    price: !(Number(listing.price) > 0) ? '' : String(listing.price),
    warrantyDays: listing.warrantyDays === undefined || listing.warrantyDays === null ? '' : String(listing.warrantyDays),
    quantity: '1',
    halfCutComponents: [],
    step: 1,
  };
}
