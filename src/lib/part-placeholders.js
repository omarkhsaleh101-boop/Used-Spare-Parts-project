// Resolves dedicated minimal greyed-out placeholder thumbnail URLs for each automotive part type.
// Works seamlessly across browser pages, dummy catalog items, and Node.js tests.

import { sanitizeImageUrl } from '../../html-utils.js';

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
      'كشاف ضباب', 'فانوس ضباب', 'شبوره', 'فوج', 'فانوس جانبي', 'سيجنال', 'اشاره',
      'fog light', 'fog lamp', 'foglight', 'turn signal', 'side marker'
    ]
  },
  {
    slug: 'headlight',
    terms: [
      'فانوس امامي', 'فانوس', 'كشاف', 'اضاءه نهاريه', 'drl', 'زينون', 'بالاست',
      'لمبات', 'لمبه', 'غطاء فانوس', 'headlight', 'headlamp', 'front light', 'xenon'
    ]
  },

  // Cooling & Fan (before general radiator / motor)
  {
    slug: 'cooling-fan',
    terms: ['مروحه', 'موتور مروحه', 'cooling fan', 'radiator fan', 'blower fan']
  },

  // Filters (before oil / fuel / AC)
  {
    slug: 'filter',
    terms: ['فلتر', 'دراير', 'مجفف', 'filter', 'air filter', 'oil filter', 'cabin filter', 'fuel filter']
  },

  // Pumps (before oil / fuel / steering / brakes / water)
  {
    slug: 'pump',
    terms: ['طرمبه', 'طلمبه', 'ماستر فرامل', 'سيرفو', 'هيدروفاك', 'pump', 'water pump', 'oil pump', 'fuel pump', 'master cylinder']
  },

  // Turbo & Spark Plugs (before general engine)
  {
    slug: 'turbo',
    terms: ['تيربو', 'توربو', 'turbo', 'turbocharger']
  },
  {
    slug: 'spark-plug',
    terms: ['بوجيه', 'كويل', 'بوبينه', 'مبينه', 'spark plug', 'ignition coil']
  },

  // Timing belts & chains
  {
    slug: 'timing-belt',
    terms: ['كاتينه', 'جنزير', 'شداد', 'سير ماكينه', 'سير مساعد', 'سير الكمبروسر', 'سير جير', 'بكر شد', 'سيور', 'timing belt', 'timing chain', 'serpentine', 'tensioner', 'pulley']
  },

  // Suspension & Steering
  {
    slug: 'wheel-bearing',
    terms: ['رولمان', 'كوره عجل', 'بيلي عجل', 'جلب وبطانات', 'wheel bearing', 'bearing', 'hub bearing', 'bushing']
  },
  {
    slug: 'shock-absorber',
    terms: ['مساعدين', 'مساعد', 'سوست', 'قاعده مساعد', 'ياي', 'shock', 'strut', 'coilover', 'spring']
  },
  {
    slug: 'steering-rack',
    terms: ['اسكترا', 'دركسيون', 'جريده', 'مقصات', 'مقص', 'كوبلن', 'كمره', 'توازن', 'استابلايزر', 'مفصلات', 'روتيلات', 'بارات', 'steering rack', 'control arm', 'tie rod', 'cv axle', 'stabilizer']
  },

  // Brakes — Pads vs Discs/Calipers
  {
    slug: 'brake-pads',
    terms: ['تيل فرامل', 'تيل طنابير', 'تيل', 'فحمات', 'brake pad', 'brake pads', 'brake shoe']
  },
  {
    slug: 'brake-disc',
    terms: ['دسكات', 'دسك', 'طنابير', 'طنبوره', 'كاليبر', 'كابل فرامل', 'وحده abs', 'حساس abs', 'فرامل', 'brake disc', 'brake rotor', 'caliper', 'abs']
  },

  // Oils & Fluids
  {
    slug: 'oil-bottle',
    terms: ['زيت الموتور', 'زيت جير', 'زيت فرامل', 'زيت', 'motor oil', 'engine oil', 'transmission fluid', 'brake fluid']
  },

  // AC & Radiator
  {
    slug: 'ac-compressor',
    terms: ['كمبروسر', 'تكييف', 'مغناطيس الكمبروسر', 'كلاتش الكمبروسر', 'ثلاجه', 'ايفابوريتور', 'بلوور', 'compressor', 'evaporator', 'ac ']
  },
  {
    slug: 'radiator',
    terms: ['رادياتير', 'رديتير', 'كوندنسر', 'كولر', 'خزان مياه', 'قربه مياه', 'ثرموستات', 'خراطيم', 'radiator', 'condenser', 'thermostat', 'intercooler']
  },

  // Battery, Alternator, Electrical, ECU/Sensors
  {
    slug: 'battery',
    terms: ['بطاريه', 'بطاريات', 'شاحن بطاريه', 'كابلات تقويه', 'اقطاب بطاريه', 'battery']
  },
  {
    slug: 'ecu-sensor',
    terms: ['كمبيوتر', 'ecu', 'حساس', 'سنسور', 'باركنج', 'sensor', 'control unit', 'module']
  },
  {
    slug: 'electrical',
    terms: ['فيوز', 'ضفيره', 'فيش', 'سوكت', 'ريلاي', 'مفاتيح الكهرباء', 'كوموديتور', 'كلاكس', 'fuse', 'relay', 'harness', 'switch', 'horn']
  },
  {
    slug: 'alternator',
    terms: ['دينامو', 'كتاوت', 'مارش', 'سلف', 'موتور سلك', 'موتور مساحات', 'alternator', 'starter']
  },

  // Mirrors & Glass
  {
    slug: 'side-mirror',
    terms: ['مرايه', 'مرايا', 'ازاز مرايه', 'side mirror', 'wing mirror', 'mirror']
  },
  {
    slug: 'windshield',
    terms: ['بربريز', 'ازاز', 'زجاج', 'مساحات', 'ريش', 'ماكينه رفع', 'windshield', 'windscreen', 'glass', 'wiper']
  },

  // Bumpers, Grilles & Body Panels
  {
    slug: 'bumper',
    terms: ['اكصدام', 'صدام', 'شبكه اماميه', 'جريل', 'سبويلر', 'bumper', 'grille', 'spoiler']
  },
  {
    slug: 'door-lock',
    terms: ['قفل باب', 'قفل مركزي', 'مقبض', 'اوكره', 'اكره', 'رافعه ازاز', 'door lock', 'door handle', 'central lock']
  },
  {
    slug: 'car-body',
    terms: ['كبوت', 'رفرف', 'باب شنطه', 'باب', 'شاسيه', 'سقف', 'عتبه', 'ركن', 'شنط سقف', 'hood', 'bonnet', 'fender', 'trunk', 'chassis', 'door']
  },

  // Wheels & Tires
  {
    slug: 'wheel-tire',
    terms: ['كاوتش', 'جنط', 'اطار', 'استبن', 'مسامير جنط', 'tire', 'tyre', 'wheel', 'rim', 'alloy']
  },

  // Keys & Remotes
  {
    slug: 'car-key',
    terms: ['مفتاح', 'ريموت', 'كارت ذكي', 'keyless', 'immobilizer', 'كونتاكت', 'key fob', 'car key', 'remote']
  },

  // Transmission & Drivetrain
  {
    slug: 'gearbox',
    terms: ['جير', 'فتيس', 'دبرياج', 'فلايويل', 'كردان', 'ديفرنس', 'ناقل الحركه', 'gearbox', 'transmission', 'clutch', 'flywheel', 'differential']
  },

  // Exhaust
  {
    slug: 'exhaust',
    terms: ['شكمان', 'كاتاليزر', 'عادم', 'exhaust', 'muffler', 'catalytic']
  },

  // Fuel System
  {
    slug: 'fuel-system',
    terms: ['تانك بنزين', 'بخاخ', 'انجكتور', 'رشاش', 'وقود', 'fuel tank', 'injector', 'fuel rail']
  },

  // Interior & Accessories
  {
    slug: 'interior',
    terms: ['تابلوه', 'طاره', 'كراسي', 'عداد', 'كونسول', 'دواسات', 'سجاد', 'ستائر', 'جلدات', 'بلاستيك', 'steering wheel', 'dashboard', 'seat', 'console', 'mats']
  },

  // Engine Core (broad fallback for engine parts)
  {
    slug: 'engine',
    terms: ['موتور', 'سلندر', 'كرنك', 'بستم', 'شنبر', 'جوان', 'مانيفولد', 'كراسي موتور', 'محرك', 'engine', 'cylinder', 'piston', 'gasket', 'manifold', 'crankshaft']
  }
]);

const CATEGORY_DEFAULT_SLUGS = Object.freeze({
  'محرك': 'engine',
  'عفشة': 'shock-absorber',
  'كهرباء': 'alternator',
  'فرامل': 'brake-disc',
  'زيوت وفلاتر': 'filter',
  'تكييف': 'ac-compressor',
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
