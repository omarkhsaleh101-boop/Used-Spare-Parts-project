import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';

import {
  CATALOG_CATEGORIES,
  PRODUCT_CATEGORIES,
  resolveLegacyCategoryAndPart
} from '../product-categories.js';
import { buildSellerImportTemplateWorkbook } from '../src/lib/import-workbook.js';
import { buildQuickImportPresetParts } from '../src/lib/quick-import-presets.js';
import { buildPrintableChecklistDocument } from '../src/lib/seller-onboarding-checklist.js';
import { resolvePartPlaceholderSlug } from '../src/lib/part-placeholders.js';
import { getBuiltInDiagram } from '../src/data/visualDiagrams.js';

const REQUIRED_NEW_PARTS = [
  // 1. Engine, Transmission & Drivetrain
  { category: 'محرك وفتيس ونقل حركة', partId: 'air_filter_housing', name_ar: 'عمة هواء' },
  { category: 'محرك وفتيس ونقل حركة', partId: 'camshaft', name_ar: 'عمود كامات' },
  { category: 'محرك وفتيس ونقل حركة', partId: 'flywheel', name_ar: 'تيرس فولام' },
  { category: 'محرك وفتيس ونقل حركة', partId: 'torque_converter', name_ar: 'كونفرتر / قربة فتيس أوتوماتيك' },
  { category: 'محرك وفتيس ونقل حركة', partId: 'catalytic_converter', name_ar: 'علبة بيئة' },
  { category: 'محرك وفتيس ونقل حركة', partId: 'muffler', name_ar: 'شكمان كامل' },
  // 2. Suspension & Steering
  { category: 'عفشة ودركسيون', partId: 'power_steering_pump', name_ar: 'طلمبة زيت باور' },
  { category: 'عفشة ودركسيون', partId: 'power_steering_reservoir', name_ar: 'خزنة زيت باور' },
  { category: 'عفشة ودركسيون', partId: 'complete_knuckle_strut_assembly', name_ar: 'ركبة كاملة - مساعد + سوستة + بطاحة + صرة + طنبورة' },
  { category: 'عفشة ودركسيون', partId: 'steering_shaft_u_joint', name_ar: 'صليبة عمود دركسيون' },
  // 3. Brakes
  { category: 'فرامل', partId: 'abs_unit', name_ar: 'جهاز / وحدة ABS' },
  { category: 'فرامل', partId: 'abs_wheel_speed_sensor', name_ar: 'حساس ABS' },
  { category: 'فرامل', partId: 'handbrake_lever', name_ar: 'عصاية فرامل يد' },
  // 4. Cooling System
  { category: 'دورة مياه وتبريد', partId: 'washer_reservoir', name_ar: 'قربة مساحات' },
  { category: 'دورة مياه وتبريد', partId: 'coolant_temp_sensor', name_ar: 'حساس حرارة' },
  // 5. Air Conditioning
  { category: 'تكييف', partId: 'ac_lines', name_ar: 'خراطيم تكييف' },
  // 6. Electrical & Controls
  { category: 'كهرباء وكنترولات', partId: 'engine_wiring_harness', name_ar: 'ضفيرة موتور' },
  { category: 'كهرباء وكنترولات', partId: 'immobilizer_key', name_ar: 'إيموبليزر / مفتاح' },
  { category: 'كهرباء وكنترولات', partId: 'abs_control_module', name_ar: 'كنترول ABS' },
  { category: 'كهرباء وكنترولات', partId: 'airbag_control_module', name_ar: 'كنترول إيرباج' },
  { category: 'كهرباء وكنترولات', partId: 'complete_fuse_box', name_ar: 'علبة فيوزات كاملة' },
  { category: 'كهرباء وكنترولات', partId: 'electronic_throttle_body', name_ar: 'بوابة إلكترونية' },
  { category: 'كهرباء وكنترولات', partId: 'distributor', name_ar: 'أسبراتير' },
  { category: 'كهرباء وكنترولات', partId: 'o2_sensor', name_ar: 'حساس شكمان' },
  { category: 'كهرباء وكنترولات', partId: 'mass_air_flow_sensor', name_ar: 'الإيرماس' },
  { category: 'كهرباء وكنترولات', partId: 'maf_map_sensor', name_ar: 'حساس هواء' },
  { category: 'كهرباء وكنترولات', partId: 'door_lock_actuator', name_ar: 'سنتر لوك / كالون باب كهرباء' },
  { category: 'كهرباء وكنترولات', partId: 'ignition_key_ecu_set', name_ar: 'طقم مفتاح وكونتاكت بالكنترول' },
  // 7. Body & Exterior
  { category: 'صاج وأجزاء خارجية', partId: 'front_half_cut', name_ar: 'نص أمامي كامل' },
  { category: 'صاج وأجزاء خارجية', partId: 'rear_half_cut', name_ar: 'نص خلفي كامل' },
  { category: 'صاج وأجزاء خارجية', partId: 'hood_hinge', name_ar: 'مفصلة كبوت' },
  { category: 'صاج وأجزاء خارجية', partId: 'trunk_hinge', name_ar: 'مفصلة شنطة' },
  { category: 'صاج وأجزاء خارجية', partId: 'door_hinge', name_ar: 'مفصلة باب' },
  { category: 'صاج وأجزاء خارجية', partId: 'roof_panel', name_ar: 'سقف' },
  { category: 'صاج وأجزاء خارجية', partId: 'trunk_lid', name_ar: 'شنطة خلفية / باب شنطة' },
  { category: 'صاج وأجزاء خارجية', partId: 'side_skirt', name_ar: 'عتب جانبي' },
  { category: 'صاج وأجزاء خارجية', partId: 'chassis_pillars', name_ar: 'قوايم وسط' },
  { category: 'صاج وأجزاء خارجية', partId: 'mud_flaps', name_ar: 'طقم دلايات رفارف' },
  { category: 'صاج وأجزاء خارجية', partId: 'fender_moldings', name_ar: 'باكتات رفارف' },
  { category: 'صاج وأجزاء خارجية', partId: 'door_quarter_glass', name_ar: 'زجاج أبواب ومثلثات' },
  { category: 'صاج وأجزاء خارجية', partId: 'hood_latch', name_ar: 'كالون كبوت' },
  { category: 'صاج وأجزاء خارجية', partId: 'trunk_latch', name_ar: 'كالون شنطة' },
  { category: 'صاج وأجزاء خارجية', partId: 'engine_splash_shield', name_ar: 'فبر وتصفيح أسفل المحرك' },
  // 8. Lights & Mirrors
  { category: 'فوانيس ومرايات', partId: 'fog_light', name_ar: 'فوج لايت / فانوس شبورة' },
  { category: 'فوانيس ومرايات', partId: 'third_brake_light', name_ar: 'فانوس ستوب علوي' },
  // 9. Interior & Cabin
  { category: 'صالون وداخلية', partId: 'rear_parcel_shelf', name_ar: 'رف سماعات خلفي' },
  { category: 'صالون وداخلية', partId: 'gear_shifter', name_ar: 'عصاية فتيس' },
  { category: 'صالون وداخلية', partId: 'door_trim_panels', name_ar: 'طقم فرش أبواب' },
  { category: 'صالون وداخلية', partId: 'steering_wheel_airbag', name_ar: 'إيرباج طارة' },
  { category: 'صالون وداخلية', partId: 'dashboard_airbag', name_ar: 'إيرباج تابلوه' },
  { category: 'صالون وداخلية', partId: 'seat_curtain_airbags', name_ar: 'إيرباج كراسي / ستائر' },
  { category: 'صالون وداخلية', partId: 'center_console', name_ar: 'كونسول وسطي كامل' },
  { category: 'صالون وداخلية', partId: 'infotainment_radio', name_ar: 'كاسيت / شاشة أصلية' },
  { category: 'صالون وداخلية', partId: 'sun_visors', name_ar: 'شماسات' },
  // 10. Fuel & Filters
  { category: 'دورة وقود وفلاتر', partId: 'fuel_tank', name_ar: 'تانك بنزين' },
  { category: 'دورة وقود وفلاتر', partId: 'fuel_rail', name_ar: 'مسطرة رشاشات' },
  { category: 'دورة وقود وفلاتر', partId: 'fuel_injectors', name_ar: 'رشاشات بنزين' }
];

test('All requested parts are synced across catalog, legacy aliases, Excel upload sheet, quick-import presets, checklist, placeholders, locales, and explorer', async () => {
  const enLocale = JSON.parse(await readFile(new URL('../locales/en.json', import.meta.url), 'utf8'));

  // 1. Catalog & PRODUCT_CATEGORIES & locales & placeholders
  const allPartsById = new Map();
  for (const cat of CATALOG_CATEGORIES) {
    for (const part of cat.parts) {
      allPartsById.set(part.id, { ...part, categoryAr: cat.name_ar });
    }
  }

  for (const item of REQUIRED_NEW_PARTS) {
    const part = allPartsById.get(item.partId);
    assert.ok(part, `Missing partId ${item.partId} in CATALOG_CATEGORIES`);
    assert.equal(part.categoryAr, item.category, `Part ${item.partId} has wrong category`);
    assert.equal(part.name_ar, item.name_ar, `Part ${item.partId} has unexpected Arabic name`);
    assert.ok(
      PRODUCT_CATEGORIES[item.category].includes(item.name_ar),
      `PRODUCT_CATEGORIES[${item.category}] missing ${item.name_ar}`
    );
    assert.ok(
      typeof enLocale[item.name_ar] === 'string' && enLocale[item.name_ar].length > 0,
      `locales/en.json missing English translation for ${item.name_ar}`
    );
    const placeholderSlug = resolvePartPlaceholderSlug({ category: item.category, subcategory: item.name_ar });
    assert.notEqual(placeholderSlug, 'generic-part', `Expected dedicated placeholder icon for ${item.name_ar}`);
  }

  // خزنة دركسيون was replaced with خزنة زيت باور, while keeping backward compatibility
  assert.equal(PRODUCT_CATEGORIES['عفشة ودركسيون'].includes('خزنة دركسيون'), false);
  assert.equal(resolveLegacyCategoryAndPart('عفشة ودركسيون', 'خزنة دركسيون').subcategory, 'خزنة زيت باور');
  assert.equal(resolveLegacyCategoryAndPart('صالون وداخلية', 'أرم رست').subcategory, 'مخدع وسط (أرم رست)');
  assert.equal(resolveLegacyCategoryAndPart('صاج وأجزاء خارجية', 'باب شنطة').subcategory, 'شنطة خلفية / باب شنطة');
  assert.equal(resolveLegacyCategoryAndPart('دورة وقود وفلاتر', 'تانك بنزين').subcategory, 'تانك بنزين');
  assert.equal(resolveLegacyCategoryAndPart('صالون وداخلية', 'كونسول').subcategory, 'كونسول وسطي كامل');

  // 2. ExcelJS upload sheet lookup tab includes every new part
  const buf = await buildSellerImportTemplateWorkbook();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const lookupSheet = wb.getWorksheet('القوائم');
  assert.ok(lookupSheet, 'Expected القوائم lookup sheet in seller import template');
  const lookupValues = new Set();
  lookupSheet.eachRow((row) => {
    row.eachCell((cell) => {
      if (typeof cell.value === 'string') lookupValues.add(cell.value);
    });
  });
  for (const item of REQUIRED_NEW_PARTS) {
    assert.ok(
      lookupValues.has(`${item.category} | ${item.name_ar}`),
      `Excel upload template lookup missing part: ${item.category} | ${item.name_ar}`
    );
  }

  // 3. Quick-import presets (full_car contains all new parts; rear_half includes new rear-only parts)
  const fullCarPresetIds = new Set(buildQuickImportPresetParts('full_car').map((p) => p.partId));
  for (const item of REQUIRED_NEW_PARTS) {
    assert.ok(fullCarPresetIds.has(item.partId), `full_car quick-import preset missing ${item.partId}`);
  }
  const rearHalfPresetIds = new Set(buildQuickImportPresetParts('rear_half').map((p) => p.partId));
  for (const rearPartId of ['muffler', 'rear_half_cut', 'trunk_lid', 'trunk_hinge', 'trunk_latch', 'third_brake_light', 'fuel_tank']) {
    assert.ok(rearHalfPresetIds.has(rearPartId), `rear_half quick-import preset missing ${rearPartId}`);
  }

  // 4. Printable onboarding checklist includes every new part and stays on 2 A4 pages
  const checklist = buildPrintableChecklistDocument({ includeConsumables: false });
  assert.equal(checklist.stats.totalPages, 2);
  for (const item of REQUIRED_NEW_PARTS) {
    assert.ok(checklist.html.includes(item.name_ar), `Printable checklist missing ${item.name_ar}`);
  }

  // 5. Explorer diagrams highlight all visibly depicted new parts
  assert.ok(getBuiltInDiagram('engine_transmission_drivetrain').pins.some((p) => p.partId === 'camshaft'));
  assert.ok(getBuiltInDiagram('engine_transmission_drivetrain').pins.some((p) => p.partId === 'flywheel'));
  assert.ok(getBuiltInDiagram('suspension_steering').pins.some((p) => p.partId === 'steering_shaft_u_joint'));
  assert.ok(getBuiltInDiagram('air_conditioning').pins.some((p) => p.partId === 'ac_lines'));
  assert.ok(getBuiltInDiagram('body_exterior').pins.some((p) => p.partId === 'door_hinge'));
  assert.ok(getBuiltInDiagram('interior_cabin').pins.some((p) => p.partId === 'steering_wheel_airbag'));
  assert.ok(getBuiltInDiagram('interior_cabin').pins.some((p) => p.partId === 'dashboard_airbag'));
  assert.ok(getBuiltInDiagram('interior_cabin').pins.some((p) => p.partId === 'infotainment_radio'));
  assert.ok(getBuiltInDiagram('interior_cabin').pins.some((p) => p.partId === 'center_console'));
  assert.ok(getBuiltInDiagram('interior_cabin').pins.some((p) => p.partId === 'sun_visors'));
});
