export const partCategories = [
  { id: 'steering-suspension', ar: 'العفشة والدركسيون', en: 'Suspension & steering', parts: [
    { id: 'steering-rack', ar: 'اسكترا / علبة دركسيون', en: 'Steering rack', terms: ['اسكترا', 'علبة دركسيون', 'steering rack', 'power steering rack'] },
    { id: 'shocks', ar: 'مساعدين', en: 'Shock absorbers', terms: ['مساعد', 'مساعدين', 'shock absorber', 'shock', 'strut'] },
    { id: 'control-arm', ar: 'مقصات', en: 'Control arms', terms: ['مقص', 'مقصات', 'control arm', 'wishbone'] },
    { id: 'tie-rod', ar: 'بارات / أطراف دركسيون', en: 'Tie rods', terms: ['بار دركسيون', 'بارات', 'طرف دركسيون', 'tie rod'] },
    { id: 'springs', ar: 'سوست عفشة', en: 'Suspension springs', terms: ['سوست', 'سوستة', 'coil spring', 'suspension spring'] }
  ] },
  { id: 'engine', ar: 'الموتور والتبريد', en: 'Engine & cooling', parts: [
    { id: 'engine-assembly', ar: 'موتور / محرك', en: 'Engine', terms: ['موتور', 'ماتور', 'محرك', 'engine'] },
    { id: 'radiator', ar: 'ردياتير', en: 'Radiator', terms: ['ردياتير', 'رديتر', 'radiator'] },
    { id: 'water-pump', ar: 'طرمبة مياه', en: 'Water pump', terms: ['طرمبة مياه', 'طلمبة مياه', 'مضخة مياه', 'water pump'] },
    { id: 'timing-belt', ar: 'سير كاتينة', en: 'Timing belt', terms: ['سير كاتينة', 'timing belt', 'timing chain'] },
    { id: 'spark-plugs', ar: 'بوجيهات', en: 'Spark plugs', terms: ['بوجيه', 'بوجيهات', 'spark plug'] }
  ] },
  { id: 'transmission', ar: 'الفتيس ونقل الحركة', en: 'Transmission & drivetrain', parts: [
    { id: 'gearbox', ar: 'فتيس / ناقل حركة', en: 'Gearbox', terms: ['فتيس', 'ناقل حركة', 'gearbox', 'transmission'] },
    { id: 'cv-axle', ar: 'كبالن / عكس', en: 'CV axle & joints', terms: ['كوبلن', 'كبالن', 'عكس', 'cv joint', 'cv axle', 'drive shaft'] },
    { id: 'clutch', ar: 'دبرياج', en: 'Clutch', terms: ['دبرياج', 'ديسك واسطوانة', 'clutch'] }
  ] },
  { id: 'brakes', ar: 'الفرامل', en: 'Brakes', parts: [
    { id: 'brake-discs', ar: 'طنابير', en: 'Brake discs', terms: ['طنبورة', 'طنابير', 'brake disc', 'brake rotor'] },
    { id: 'brake-pads', ar: 'تيل فرامل', en: 'Brake pads', terms: ['تيل فرامل', 'تيل', 'brake pad'] },
    { id: 'calipers', ar: 'كاليبر فرامل', en: 'Brake calipers', terms: ['كاليبر', 'brake caliper'] }
  ] },
  { id: 'ac', ar: 'التكييف', en: 'Air conditioning', parts: [
    { id: 'ac-compressor', ar: 'كباس تكييف', en: 'AC compressor', terms: ['كباس', 'كمبروسر', 'compressor'] },
    { id: 'ac-condenser', ar: 'سربنتينة تكييف', en: 'AC condenser', terms: ['سربنتينة', 'مكثف تكييف', 'ac condenser', 'a/c condenser'] }
  ] },
  { id: 'electrical', ar: 'الكهرباء والإنارة', en: 'Electrical & lighting', parts: [
    { id: 'headlights', ar: 'فوانيس', en: 'Vehicle lamps', terms: ['فانوس', 'فوانيس', 'headlight', 'headlamp', 'tail light', 'taillight'] },
    { id: 'alternator', ar: 'دينامو', en: 'Alternator', terms: ['دينامو', 'alternator'] },
    { id: 'starter', ar: 'مارش', en: 'Starter motor', terms: ['مارش', 'starter'] },
    { id: 'battery', ar: 'بطارية', en: 'Battery', terms: ['بطارية', 'بطاريه', 'battery'] }
  ] },
  { id: 'body', ar: 'الصاج والهيكل', en: 'Body panels', parts: [
    { id: 'bumper', ar: 'اكصدام', en: 'Bumper', terms: ['اكصدام', 'اكسدام', 'صدّام', 'صدام', 'bumper'] },
    { id: 'fender', ar: 'رفرف', en: 'Fender', terms: ['رفرف', 'fender', 'wing panel'] },
    { id: 'door', ar: 'باب', en: 'Door', terms: ['باب', 'door'] }
  ] },
  { id: 'fuel-filters', ar: 'الوقود والفلاتر', en: 'Fuel & filters', parts: [
    { id: 'fuel-pump', ar: 'طرمبة بنزين', en: 'Fuel pump', terms: ['طرمبة بنزين', 'طلمبة بنزين', 'مضخة وقود', 'fuel pump'] },
    { id: 'oil-filter', ar: 'فلتر زيت', en: 'Oil filter', terms: ['فلتر زيت', 'oil filter'] },
    { id: 'air-filter', ar: 'فلتر هواء', en: 'Air filter', terms: ['فلتر هواء', 'فلتر هوا', 'air filter'] }
  ] }
];

import { matchesYear } from './csv-import.js';

export function normalizeSearchValue(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/\s+/g, ' ');
}

export function filterParts(listings, filters = {}) {
  const { make = '', model = '', year = '', queryText = '', category = '', part = '' } = filters;
  const group = partCategories.find(item => item.id === category);
  if ((category && !group) || (part && !group?.parts.some(item => item.id === part))) return [];
  const matchingParts = part ? group.parts.filter(item => item.id === part) : group?.parts;
  const search = normalizeSearchValue(queryText);
  const selected = value => value && normalizeSearchValue(value) !== 'all';
  return listings.filter(item => {
    if (selected(make) && normalizeSearchValue(item.make) !== normalizeSearchValue(make)) return false;
    if (selected(model) && normalizeSearchValue(item.model) !== normalizeSearchValue(model)) return false;
    if (selected(year)) {
      if (normalizeSearchValue(item.year) !== normalizeSearchValue(year) && !matchesYear(item.year, year)) {
        return false;
      }
    }
    if (matchingParts && !matchingParts.some(entry =>
      entry.terms.some(term => normalizeSearchValue(item.partName).includes(normalizeSearchValue(term)))
    )) return false;
    return !search || [item.partName, item.partNumber, item.make, item.model, item.year, item.fitmentEvidence]
      .some(value => normalizeSearchValue(value).includes(search));
  });
}
