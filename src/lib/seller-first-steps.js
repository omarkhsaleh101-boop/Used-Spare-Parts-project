/**
 * Seller first-steps onboarding (خطواتك الأولى).
 *
 * Pure helpers shared by the seller dashboard checklist, the import page
 * CSV template download, and unit tests. No DOM, no network: completion
 * state is derived only from the seller's real profile + listings.
 */

// Canonical import columns. Must stay in sync with the import parser
// (csv-import.js mapImportHeader / src/lib/import-workbook.js
// IMPORT_TEMPLATE_COLUMNS) — a unit test asserts every header maps.
export const CSV_TEMPLATE_HEADERS = Object.freeze([
  'partName',
  'partNumber',
  'make',
  'model',
  'year',
  'engineCC',
  'category',
  'subcategory',
  'position',
  'partType',
  'conditionGrade',
  'manufacturerCountry',
  'source',
  'price',
  'warrantyDays',
  'quantity',
  'photoUrl'
]);

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Downloadable CSV import template: exact parser headers plus one example
 * row that is clearly marked as an example to delete, never real inventory.
 */
export function buildCsvImportTemplate() {
  const example = {
    partName: 'مثال — احذف السطر ده قبل الرفع: كباس تكييف سيراتو',
    partNumber: '',
    make: 'kia',
    model: 'cerato',
    year: '2015',
    engineCC: '',
    category: 'تكييف',
    subcategory: 'كباس تكييف',
    position: '',
    partType: 'استيراد (مستعمل أصلي)',
    conditionGrade: 'جيدة جداً (استعمال نظيف)',
    manufacturerCountry: '',
    source: '',
    price: '7400',
    warrantyDays: '14',
    quantity: '1',
    photoUrl: ''
  };
  const lines = [
    CSV_TEMPLATE_HEADERS.join(','),
    CSV_TEMPLATE_HEADERS.map((header) => csvCell(example[header])).join(',')
  ];
  // BOM so Excel opens Arabic text correctly.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function hasText(value, minLength = 1) {
  return String(value ?? '').trim().length >= minLength;
}

export function isSellerProfileComplete(profile) {
  if (!profile || typeof profile !== 'object') return false;
  const hasStore = hasText(profile.storeName, 2);
  const hasPhone = hasText(profile.phone, 7);
  const hasPlace = hasText(profile.governorate) || hasText(profile.address, 5);
  return hasStore && hasPhone && hasPlace;
}

function listingHasPhoto(listing) {
  if (!listing || typeof listing !== 'object') return false;
  if (Array.isArray(listing.photoUrls) && listing.photoUrls.some((url) => hasText(url))) return true;
  return hasText(listing.photoUrl) || hasText(listing.imageUrl);
}

/**
 * WhatsApp share deep link (wa.me with prefilled Egyptian message).
 * This only opens WhatsApp with text ready — nothing is sent automatically.
 */
export function buildWhatsAppShareHref({ storeName = '', storeUrl = '', partName = '' } = {}) {
  const name = String(storeName || '').trim();
  const url = String(storeUrl || '').trim();
  const part = String(partName || '').trim();
  const lines = [
    part
      ? `السلام عليكم، عندنا ${part} متوفرة في ${name || 'متجرنا'} على سوق الأصلي.`
      : `السلام عليكم، ده متجر ${name || 'قطع الغيار'} على سوق الأصلي — قطع استيراد بصور وفيديو قبل الدفع.`
  ];
  if (url) lines.push(url);
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * Build the dashboard first-steps checklist state.
 * Shown while the seller has no listings or an incomplete store profile;
 * hidden once they are actually selling.
 */
export function buildSellerFirstSteps({ profile = null, listings = [], sellerId = '', origin = '' } = {}) {
  const safeListings = Array.isArray(listings) ? listings : [];
  const profileDone = isSellerProfileComplete(profile);
  const firstListingDone = safeListings.length > 0;
  const photoDone = safeListings.some(listingHasPhoto);
  const storeUrl = sellerId
    ? `${String(origin || '').replace(/\/$/, '')}/seller_profile?id=${encodeURIComponent(sellerId)}`
    : '';

  const steps = [
    {
      id: 'profile',
      done: profileDone,
      href: '/seller_account',
      labelAr: 'أكمل بيانات المحل',
      labelEn: 'Complete your store details',
      hintAr: 'اسم المحل ورقم الواتساب والمحافظة عشان المشتري يوصلك.',
      hintEn: 'Store name, WhatsApp number and governorate so buyers can reach you.'
    },
    {
      id: 'first-listing',
      done: firstListingDone,
      href: '/seller_product_creation',
      labelAr: 'ضيف أول قطعة',
      labelEn: 'Add your first part',
      hintAr: 'صورة القطعة، العربية، اسم القطعة والسعر — وبس.',
      hintEn: 'Photo, car, part name and price — that is it.'
    },
    {
      id: 'import',
      done: firstListingDone,
      href: '/seller_product_import',
      labelAr: 'أو ارفع مخزونك بالإكسل',
      labelEn: 'Or import your stock with Excel',
      hintAr: 'حمّل القالب الجاهز، املاه، وارفعه مرة واحدة.',
      hintEn: 'Download the ready template, fill it in, upload once.'
    },
    {
      id: 'photo',
      done: photoDone,
      href: '/seller_product_creation',
      labelAr: 'صوّر القطعة الحقيقية',
      labelEn: 'Photograph the actual part',
      hintAr: 'المشتري بيوافق على الصورة والفيديو قبل ما يدفع.',
      hintEn: 'Buyers approve the photo and video before paying.'
    },
    {
      id: 'share',
      done: false,
      optional: true,
      href: buildWhatsAppShareHref({ storeName: profile?.storeName || '', storeUrl }),
      external: true,
      labelAr: 'شارك متجرك على واتساب',
      labelEn: 'Share your store on WhatsApp',
      hintAr: 'ابعت لينك متجرك لعملائك برسالة جاهزة.',
      hintEn: 'Send your store link to customers with a ready message.'
    }
  ];

  const completable = steps.filter((step) => !step.optional && step.id !== 'import');
  const doneCount = completable.filter((step) => step.done).length;
  return {
    show: !firstListingDone || !profileDone,
    steps,
    doneCount,
    totalCount: completable.length,
    progressPercent: completable.length
      ? Math.round((doneCount / completable.length) * 100)
      : 100
  };
}
