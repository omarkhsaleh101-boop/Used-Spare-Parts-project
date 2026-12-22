// Resolves dedicated minimal greyed-out placeholder thumbnail URLs for each automotive part type.
// Works seamlessly across browser pages, dummy catalog items, and Node.js tests.

import { sanitizeImageUrl } from '../../../html-utils.js';

export const PART_PLACEHOLDER_BASE_PATH = '/assets/part-placeholders';

const LEGACY_PLACEHOLDER_URL_PATTERNS = [
  /^https?:\/\/placehold\.co\//i,
  /^https?:\/\/via\.placeholder\.com\//i,
  /^https?:\/\/lh3\.googleusercontent\.com\/aida-public\//i,
  /^\/seller-app-icon\.svg$/i
];

function normalizeLookupText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Arabic diacritics & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

// Ordered from most specific part shapes to broader categories so e.g.
// "فانوس خلفي" resolves to taillight before "فانوس" matches headlight,
// and "فلتر زيت" resolves to filter before "زيت" matches oil-bottle.
const KEYWORD_RULES = Object.freeze([
  // Lighting — Rear / Fog / Front (Headlight)
  {
    slug: 'taillight',
    terms: [
      'فانوس خلفي', 'فانوس شنطه', 'ضوء فرامل', 'فرامل ثالث', 'اسطوب', 'استوب',
      'كشاف خلفي', 'لمبه خلفي', 'taillight', 'tail light', 'tail lamp', 'brake light', 'rear lamp'
    ]
  },
  {
    slug: 'foglight',
    terms: [
      'كشاف ضباب', 'فانوس ضباب', 'شبوره', 'فوج', 'فانوس جانبي', 'سيجنال', 'اشاره', 'غماز',
      'fog light', 'fog lamp', 'foglight', 'turn signal', 'side marker'
    ]
  },
  {
    slug: 'headlight',
    terms: [
      'كشاف امامي', 'فانوس امامي', 'فانوس صالون', 'فانوس', 'كشاف', 'اضاءه نهاريه', 'drl', 'زينون', 'بالاست',
      'لمبات', 'لمبه', 'غطاء فانوس', 'headlight', 'headlamp', 'front light', 'xenon', 'dome light'
    ]
  },

  // Cooling & Fan (before general radiator / motor)
  {
    slug: 'cooling-fan',
    terms: ['مروحه', 'موتور مروحه', 'بلاور', 'بلوور', 'cooling fan', 'radiator fan', 'blower fan', 'blower']
  },

  // Filters (before oil / fuel / AC)
  {
    slug: 'filter',
    terms: ['فلتر', 'دراير', 'مجفف', 'خزان فريون', 'filter', 'air filter', 'oil filter', 'cabin filter', 'fuel filter', 'receiver drier']
  },

  // Pumps (before oil / fuel / steering / brakes / water)
  {
    slug: 'pump',
    terms: ['طرمبه', 'طلمبه', 'ماستر فرامل', 'سيرفو', 'هيدروفاك', 'عوامه بنزين', 'pump', 'water pump', 'oil pump', 'fuel pump', 'master cylinder', 'fuel sender']
  },

  // Turbo & Spark Plugs (before general engine)
  {
    slug: 'turbo',
    terms: ['تيربو', 'توربو', 'turbo', 'turbocharger']
  },
  {
    slug: 'spark-plug',
    terms: ['بوجيه', 'سلوك بوجيهات', 'كويل اشعال', 'كويل', 'بوبينه', 'مبينه', 'spark plug', 'ignition coil']
  },

  // Timing belts & chains
  {
    slug: 'timing-belt',
    terms: ['كاتينه', 'سير كاتينه', 'جنزير', 'شداد', 'سير ماكينه', 'سير مساعد', 'سير الكمبروسر', 'سير جير', 'بكر شد', 'سيور', 'timing belt', 'timing chain', 'serpentine', 'tensioner', 'pulley']
  },

  // Suspension & Steering
  {
    slug: 'wheel-bearing',
    terms: ['سره', 'صره', 'رولمان', 'كوره عجل', 'بيلي عجل', 'جلب وبطانات', 'wheel bearing', 'wheel hub', 'bearing', 'hub bearing', 'bushing']
  },
  {
    slug: 'shock-absorber',
    terms: ['ركبه كامله', 'مساعد كامل', 'مساعدين', 'مساعد', 'سوسته', 'سوست', 'بطاحه', 'قاعده مساعد', 'ياي', 'shock', 'strut', 'coilover', 'spring', 'knuckle']
  },
  {
    slug: 'steering-rack',
    terms: [
      'اسكترا', 'قطمه دركسيون', 'عمود دركسيون', 'صليبه عمود دركسيون', 'خزنه زيت باور', 'خزنه دركسيون', 'دركسيون', 'جريده',
      'مقصات', 'مقص', 'كوبلن', 'قنطره', 'كمره', 'تيش ميزان', 'ميزان', 'توازن',
      'استابلايزر', 'مفصلات', 'روتيلات', 'بارات', 'steering rack', 'steering column', 'power steering reservoir',
      'steering gearbox', 'steering shaft', 'control arm', 'tie rod', 'cv axle', 'stabilizer', 'subframe', 'sway bar'
    ]
  },

  // Brakes — Pads vs Discs/Calipers
  {
    slug: 'brake-pads',
    terms: ['تيل فرامل', 'تيل طنابير', 'تيل', 'فحمات', 'brake pad', 'brake pads', 'brake shoe']
  },
  {
    slug: 'brake-disc',
    terms: ['دسكات', 'دسك', 'طنابير', 'طنبوره', 'كاليبر', 'كابل فرامل', 'عصايه فرامل يد', 'جهاز / وحده abs', 'وحده abs', 'حساس abs', 'فرامل', 'brake disc', 'brake rotor', 'caliper', 'handbrake', 'abs']
  },

  // Oils & Fluids
  {
    slug: 'oil-bottle',
    terms: ['زيت الموتور', 'زيت جير', 'زيت فرامل', 'كارتيره زيت', 'زيت', 'motor oil', 'engine oil', 'transmission fluid', 'brake fluid', 'oil pan']
  },

  // AC & Radiator
  {
    slug: 'ac-compressor',
    terms: [
      'كباس تكييف', 'قاعده كباس', 'كمبروسر', 'سربنتينه فريون', 'ثلاجه تكييف', 'كويل داخلي', 'مواسير تكييف',
      'تكييف', 'مغناطيس الكمبروسر', 'كلاتش الكمبروسر', 'ثلاجه', 'ايفابوريتور',
      'compressor', 'evaporator', 'condenser', 'ac lines', 'ac '
    ]
  },
  {
    slug: 'radiator',
    terms: ['رادياتير', 'رديتير', 'كوندنسر', 'كولر', 'مبرد زيت', 'انتركولر', 'خزان مياه', 'قربه مياه', 'ثرموستات', 'خراطيم', 'radiator', 'thermostat', 'intercooler', 'oil cooler', 'expansion tank']
  },

  // Battery, Alternator, Electrical, ECU/Sensors
  {
    slug: 'battery',
    terms: ['بطاريه', 'بطاريات', 'كابل بطاريه', 'قعده بطاريه', 'قاعده بطاريه', 'شاحن بطاريه', 'كابلات تقويه', 'اقطاب بطاريه', 'battery']
  },
  {
    slug: 'ecu-sensor',
    terms: ['كنترول موتور', 'كنترول فتيس', 'كنترول abs', 'كنترول ايرباج', 'كنترول', 'كمبيوتر', 'بوابه الكترونيه', 'ecu', 'tcu', 'حساس الايرماس', 'ايرماس', 'حساس', 'سنسور', 'باركنج', 'sensor', 'control unit', 'module']
  },
  {
    slug: 'electrical',
    terms: ['اسبراتير', 'اسبرتير', 'distributor', 'علبه فيوزات', 'فيوز', 'ضفيره', 'زراير زجاج', 'ذراع مساحات داخلي', 'ذراع اشارات', 'فيش', 'سوكت', 'ريلاي', 'مفاتيح الكهرباء', 'كوموديتور', 'كلاكس', 'fuse', 'relay', 'harness', 'switch', 'horn', 'stalk']
  },
  {
    slug: 'alternator',
    terms: ['دينامو', 'كتاوت', 'مارش', 'سلف', 'موتور سلك', 'موتور مساحات', 'موتور قربه مساحات', 'ماكينه زجاج', 'alternator', 'starter', 'wiper motor', 'window regulator']
  },

  // Mirrors & Glass
  {
    slug: 'side-mirror',
    terms: ['مرايه باب', 'مرايه صالون', 'مرايه', 'مرايا', 'ازاز مرايه', 'side mirror', 'wing mirror', 'rearview mirror', 'mirror']
  },
  {
    slug: 'windshield',
    terms: ['بربريز', 'ازاز', 'زجاج', 'ذراع مساحات خارجي', 'قربه مساحات', 'مساحات', 'ريش', 'ماكينه رفع', 'windshield', 'windscreen', 'glass', 'wiper', 'washer reservoir']
  },

  // Bumpers, Grilles & Body Panels
  {
    slug: 'bumper',
    terms: ['اكصدام', 'صدام', 'ستاره', 'شبكه', 'جريل', 'سبويلر', 'bumper', 'valance', 'grille', 'spoiler']
  },
  {
    slug: 'door-lock',
    terms: ['سنتر لوك', 'كالون باب كهرباء', 'كالون كبوت', 'كالون شنطه', 'كالون', 'مقبض قفل باب', 'قفل باب', 'قفل مركزي', 'مقبض', 'اوكره', 'اكره', 'رافعه ازاز', 'door lock', 'door handle', 'central lock', 'latch']
  },
  {
    slug: 'car-body',
    terms: ['نص امامي', 'نص خلفي', 'صدر صاج', 'باكتات ابواب', 'طقم دلايات رفارف', 'دلايات رفارف', 'مفصله', 'فبر وتصفيح', 'عتب جانبي', 'قوايم وسط', 'شاسيه / قوايم', 'شنطه خلفيه', 'كبوت', 'رفرف', 'باب شنطه', 'باب', 'شاسيه', 'سقف', 'عتبه', 'ركن', 'شنط سقف', 'hood', 'bonnet', 'fender', 'trunk', 'chassis', 'door', 'half cut', 'core support', 'mud flaps', 'hinge', 'side skirt', 'splash shield', 'roof']
  },

  // Wheels & Tires
  {
    slug: 'wheel-tire',
    terms: ['كاوتش', 'جنط', 'جنوط', 'اطار', 'استبن', 'مسامير جنط', 'tire', 'tyre', 'wheel', 'rim', 'rims', 'alloy']
  },

  // Keys & Remotes
  {
    slug: 'car-key',
    terms: ['طقم مفتاح وكونتاكت', 'ايموبليزر', 'مفتاح', 'ريموت', 'كارت ذكي', 'keyless', 'immobilizer', 'كونتاكت', 'key fob', 'car key', 'remote', 'ignition switch']
  },

  // Transmission & Drivetrain
  {
    slug: 'gearbox',
    terms: ['فتيس اوتوماتيك', 'فتيس عاده', 'كونفرتر', 'طنجره', 'فولام', 'جير', 'فتيس', 'دبرياج', 'فلايويل', 'عمود كردان', 'كردان', 'دفرنسيل', 'ديفرنس', 'كارونه', 'ناقل الحركه', 'عصايه فتيس', 'gearbox', 'transmission', 'clutch', 'flywheel', 'torque converter', 'differential', 'driveshaft', 'gear shifter']
  },

  // Exhaust
  {
    slug: 'exhaust',
    terms: ['علبه بيئه', 'علبه شكمان', 'شكمان', 'كاتاليزر', 'عادم', 'exhaust', 'muffler', 'catalytic']
  },

  // Fuel System
  {
    slug: 'fuel-system',
    terms: ['تانك بنزين', 'مسطره رشاشات', 'رشاشات بنزين', 'كربراتير', 'بخاخ', 'انجكتور', 'رشاش', 'وقود', 'fuel tank', 'carburetor', 'injector', 'fuel rail']
  },

  // Interior & Accessories
  {
    slug: 'interior',
    terms: [
      'تابلوه', 'طاره', 'طقم كراسي', 'كراسي', 'عداد تابلوه', 'عداد', 'درج تابلوه', 'مخدع وسط', 'ارم رست',
      'فرش سقف', 'طقم فرش ابواب', 'فرش ابواب', 'دواسه موكيت', 'دواسات', 'رف سماعات خلفي', 'رف كاست', 'حزام امان', 'كونسول',
      'ايرباج', 'سماعات', 'شماسات', 'كاسيت', 'شاشه اصليه', 'سجاد', 'ستائر', 'جلدات', 'بلاستيك',
      'steering wheel', 'dashboard', 'instrument cluster', 'glove box', 'airbag', 'speaker', 'sun visor', 'infotainment', 'radio', 'door trim',
      'seat', 'armrest', 'headliner', 'floor mat', 'parcel shelf', 'seat belt', 'console', 'mats'
    ]
  },

  // Engine Core (broad fallback for engine parts)
  {
    slug: 'engine',
    terms: [
      'موتور كامل', 'شورت بلوك', 'وش سلندر', 'قواعد موتور', 'بوابه منافولد', 'منافولد', 'عمه هواء', 'عمود كرنك', 'عمود كامات',
      'موتور', 'سلندر', 'كرنك', 'كامات', 'بستم', 'شنبر', 'جوان', 'مانيفولد', 'كراسي موتور', 'محرك',
      'engine', 'short block', 'cylinder', 'piston', 'gasket', 'manifold', 'throttle body', 'crankshaft', 'camshaft', 'air filter housing'
    ]
  }
]);

const CATEGORY_DEFAULT_SLUGS = Object.freeze({
  // New 10 canonical Main Categories
  'محرك وفتيس ونقل حركة': 'engine',
  'عفشة ودركسيون': 'shock-absorber',
  'فرامل': 'brake-disc',
  'دورة مياه وتبريد': 'radiator',
  'تكييف': 'ac-compressor',
  'كهرباء وكنترولات': 'alternator',
  'صاج وأجزاء خارجية': 'car-body',
  'فوانيس ومرايات': 'headlight',
  'صالون وداخلية': 'interior',
  'دورة وقود وفلاتر': 'filter',
  // Legacy 21 categories (backward compatibility)
  'محرك': 'engine',
  'عفشة': 'shock-absorber',
  'كهرباء': 'alternator',
  'زيوت وفلاتر': 'filter',
  'فوانيس وكشافات': 'headlight',
  'رديتير وتبريد': 'radiator',
  'صاج ودوكو': 'bumper',
  'إكسسوارات وقطع بلاستيك': 'interior',
  'زجاج ومرايات': 'windshield',
  'كمبيوتر سيارات': 'ecu-sensor',
  'إطارات': 'wheel-tire',
  'بطاريات': 'battery',
  'مفاتيح وريموتات': 'car-key',
  'ناقل الحركة (جير)': 'gearbox',
  'عادم': 'exhaust',
  'داخلية وتابلوه': 'interior',
  'أبواب وأقفال': 'door-lock',
  'نظام الوقود': 'fuel-system',
  'سيور وجنازير': 'timing-belt'
});

/**
 * Resolves the best minimal placeholder illustration slug for a part based on its
 * subcategory, partName, and category (Arabic & English).
 */
export function resolvePartPlaceholderSlug(itemOrMeta = {}) {
  const subcategory = normalizeLookupText(
    itemOrMeta?.subcategory ?? itemOrMeta?.part ?? itemOrMeta?.partType ?? ''
  );
  const partName = normalizeLookupText(
    itemOrMeta?.partName ?? itemOrMeta?.part_name ?? itemOrMeta?.title ?? ''
  );
  const rawCategory = String(itemOrMeta?.category ?? '').trim();
  const normCategory = normalizeLookupText(rawCategory);

  const primaryText = `${subcategory} ${partName}`.trim();
  if (primaryText) {
    for (const rule of KEYWORD_RULES) {
      for (const term of rule.terms) {
        if (primaryText.includes(term)) {
          return rule.slug;
        }
      }
    }
  }

  if (rawCategory && Object.prototype.hasOwnProperty.call(CATEGORY_DEFAULT_SLUGS, rawCategory)) {
    return CATEGORY_DEFAULT_SLUGS[rawCategory];
  }

  if (normCategory) {
    for (const [catKey, slug] of Object.entries(CATEGORY_DEFAULT_SLUGS)) {
      if (normalizeLookupText(catKey) === normCategory) {
        return slug;
      }
    }
    for (const rule of KEYWORD_RULES) {
      for (const term of rule.terms) {
        if (normCategory.includes(term)) {
          return rule.slug;
        }
      }
    }
  }

  return 'generic-part';
}

export function getPartPlaceholderUrl(itemOrMeta = {}) {
  const slug = resolvePartPlaceholderSlug(itemOrMeta);
  return `${PART_PLACEHOLDER_BASE_PATH}/${slug}.svg`;
}

export function isPartPlaceholderUrl(url) {
  return String(url ?? '').trim().startsWith(`${PART_PLACEHOLDER_BASE_PATH}/`);
}

/**
 * Detects missing URLs as well as old generic placeholder URLs (e.g. placehold.co text boxes
 * or hardcoded unrelated demo photos) so those listings display their dedicated part-type graphic.
 */
export function isPlaceholderOrEmptyPhotoUrl(url) {
  const raw = String(url ?? '').trim();
  if (!raw) return true;
  if (isPartPlaceholderUrl(raw)) return true;
  return LEGACY_PLACEHOLDER_URL_PATTERNS.some(re => re.test(raw));
}

/**
 * Extracts real (non-placeholder) sanitized photo URLs from a listing object.
 */
export function getRealProductPhotos(item = {}) {
  const candidates = [];
  if (item?.imageDataUrl) candidates.push(item.imageDataUrl);
  if (Array.isArray(item?.photoUrls)) candidates.push(...item.photoUrls);
  if (Array.isArray(item?.photo_urls)) candidates.push(...item.photo_urls);
  if (item?.photoUrl) candidates.push(item.photoUrl);
  if (item?.photo_url) candidates.push(item.photo_url);

  const real = [];
  for (const raw of candidates) {
    const safe = sanitizeImageUrl(raw, '');
    if (safe && !isPlaceholderOrEmptyPhotoUrl(safe) && !real.includes(safe)) {
      real.push(safe);
    }
  }
  return real;
}

/**
 * Returns true when the listing has at least one genuine uploaded product image
 * (excluding missing URLs and placeholder SVGs / legacy placeholder services).
 */
export function hasUploadedProductPhoto(item = {}) {
  return getRealProductPhotos(item).length > 0;
}

/**
 * Stably prioritizes listings with genuine uploaded images ahead of listings
 * using fallback placeholders, preserving relative order within each group.
 */
export function prioritizeListingsWithUploadedPhotos(listings = []) {
  if (!Array.isArray(listings) || listings.length <= 1) {
    return Array.isArray(listings) ? [...listings] : [];
  }
  const withPhotos = [];
  const withoutPhotos = [];
  for (let i = 0; i < listings.length; i += 1) {
    const item = listings[i];
    if (hasUploadedProductPhoto(item)) {
      withPhotos.push(item);
    } else {
      withoutPhotos.push(item);
    }
  }
  if (withPhotos.length === 0 || withoutPhotos.length === 0) {
    return [...listings];
  }
  return [...withPhotos, ...withoutPhotos];
}

/**
 * Returns the first valid real uploaded product image, or falls back to the dedicated
 * minimal greyed-out SVG placeholder for that specific part type.
 */
export function resolveProductThumbnail(item = {}) {
  const realPhotos = getRealProductPhotos(item);
  if (realPhotos.length > 0) {
    return realPhotos[0];
  }
  return getPartPlaceholderUrl(item);
}

