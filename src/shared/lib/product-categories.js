// Canonical 2-level automotive spare parts catalog (Main Category > Sub-part)
// paired with dynamic Position / Side presets and backward-compatible legacy mapping.

export const SHOW_CONSUMABLES = true;

export const OTHER_CATEGORY_NAME = 'أخرى';
export const OTHER_PART_NAME = 'أخرى';

const OTHER_CATEGORY_RECORD = Object.freeze({
  id: 'other',
  name_ar: OTHER_CATEGORY_NAME,
  name_en: 'Other',
  aliases: Object.freeze(['أخرى', 'اخرى', 'other', 'غير ذلك']),
  parts: Object.freeze([])
});

function buildOtherPartRecord(categoryId = 'other', categoryAr = OTHER_CATEGORY_NAME, categoryEn = 'Other') {
  return Object.freeze({
    id: 'other',
    category_id: categoryId,
    category_ar: categoryAr,
    category_en: categoryEn,
    name_ar: OTHER_PART_NAME,
    name_en: 'Other',
    position_type: 'none',
    omit_set_option: false,
    included_components: Object.freeze([]),
    is_consumable: false,
    requires_engine_cc: false,
    search_aliases: Object.freeze(['أخرى', 'اخرى', 'other', 'غير ذلك'])
  });
}

const DEFAULT_OTHER_PART_RECORD = buildOtherPartRecord();

export function isOtherTaxonomyValue(value) {
  const norm = normalizeLookup(value);
  return norm === 'اخري' || norm === 'other' || norm === 'غير ذلك';
}

export const POSITION_TYPES = Object.freeze({
  NONE: 'none',
  FOUR_CORNERS: '4_corners',
  FRONT_REAR: 'front_rear',
  LEFT_RIGHT: 'left_right'
});

export const POSITION_PRESETS = Object.freeze({
  '4_corners': Object.freeze([
    Object.freeze({ id: 'front_right', ar: 'أمامي يمين', en: 'Front Right', aliases: ['امامي يمين', 'قدام يمين', 'يمين امامي', 'front right', 'fr', 'rh front'] }),
    Object.freeze({ id: 'front_left', ar: 'أمامي شمال', en: 'Front Left', aliases: ['امامي شمال', 'امامي يسار', 'قدام شمال', 'شمال امامي', 'front left', 'fl', 'lh front'] }),
    Object.freeze({ id: 'rear_right', ar: 'خلفي يمين', en: 'Rear Right', aliases: ['خلفي يمين', 'ورا يمين', 'يمين خلفي', 'rear right', 'rr', 'rh rear'] }),
    Object.freeze({ id: 'rear_left', ar: 'خلفي شمال', en: 'Rear Left', aliases: ['خلفي شمال', 'خلفي يسار', 'ورا شمال', 'شمال خلفي', 'rear left', 'rl', 'lh rear'] }),
    Object.freeze({ id: 'front_set', ar: 'طقم أمامي', en: 'Front Set', aliases: ['طقم امامي', 'جوز امامي', 'امامي طقم', 'front set', 'front pair'] }),
    Object.freeze({ id: 'rear_set', ar: 'طقم خلفي', en: 'Rear Set', aliases: ['طقم خلفي', 'جوز خلفي', 'خلفي طقم', 'rear set', 'rear pair'] }),
    Object.freeze({ id: 'full_set', ar: 'طقم كامل', en: 'Full Set', aliases: ['طقم كامل', 'كامل', 'طقم 4', 'full set', 'complete set', 'set of 4'] })
  ]),
  'front_rear': Object.freeze([
    Object.freeze({ id: 'front', ar: 'أمامي', en: 'Front', aliases: ['امامي', 'قدام', 'امام', 'front'] }),
    Object.freeze({ id: 'rear', ar: 'خلفي', en: 'Rear', aliases: ['خلفي', 'ورا', 'خلف', 'rear', 'back'] }),
    Object.freeze({ id: 'full_set', ar: 'طقم كامل', en: 'Full Set', aliases: ['طقم كامل', 'كامل', 'امامي وخلفي', 'full set', 'front and rear'] })
  ]),
  'left_right': Object.freeze([
    Object.freeze({ id: 'right', ar: 'يمين', en: 'Right', aliases: ['يمين', 'ايمن', 'right', 'rh'] }),
    Object.freeze({ id: 'left', ar: 'شمال', en: 'Left', aliases: ['شمال', 'يسار', 'ايسر', 'left', 'lh'] }),
    Object.freeze({ id: 'pair', ar: 'طقم يمين وشمال', en: 'Pair', aliases: ['طقم يمين وشمال', 'يمين وشمال', 'جوز', 'زوج', 'طقم', 'pair', 'both', 'left and right', 'set'] })
  ])
});

export const ALL_POSITION_OPTIONS = Object.freeze((() => {
  const byId = new Map();
  for (const list of Object.values(POSITION_PRESETS)) {
    for (const option of list) {
      if (!byId.has(option.id)) {
        byId.set(option.id, option);
      }
    }
  }
  return Object.freeze(Array.from(byId.values()));
})());

function normalizeLookup(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[()\[\]{}،,./\\\-_|:+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Complete list of automotive parts whose fitment depends on Engine Displacement (CC).
// Parts NOT in this set (body panels, lights, mirrors, glass, interior, brakes, cabin electrical, etc.)
// fit identically across engine displacements and are unaffected by Engine CC filters.
export const ENGINE_CC_SENSITIVE_PART_IDS = Object.freeze(new Set([
  // 1. Engine, Transmission & Drivetrain (all 23 parts)
  'complete_engine',
  'short_block',
  'cylinder_head',
  'oil_pan',
  'engine_mounts',
  'automatic_transmission',
  'manual_transmission',
  'manifold',
  'throttle_body',
  'carburetor',
  'timing_belt',
  'turbocharger',
  'oil_pump',
  'clutch_kit',
  'driveshaft',
  'complete_differential',
  'differential_crown_pinion',
  'air_filter_housing',
  'camshaft',
  'flywheel',
  'torque_converter',
  'catalytic_converter',
  'muffler',
  // 2. Suspension & Steering (engine-driven / transmission-coupled only)
  'power_steering_pump',
  'cv_axle',
  // 4. Cooling System (engine-matched cooling & heat exchange)
  'radiator',
  'radiator_fan',
  'radiator_hoses',
  'water_pump',
  'cooler',
  'coolant_temp_sensor',
  // 5. Air Conditioning (engine-mounted compressor, bracket & routing)
  'ac_compressor',
  'ac_compressor_bracket',
  'ac_lines',
  // 6. Electrical & Control Units (engine/powertrain ignition, charging, ECU & sensors)
  'starter_motor',
  'alternator',
  'spark_plugs',
  'ignition_coil_pack',
  'ignition_coil',
  'spark_plug_wires',
  'engine_control_unit',
  'transmission_control_unit',
  'engine_wiring_harness',
  'electronic_throttle_body',
  'distributor',
  'o2_sensor',
  'mass_air_flow_sensor',
  'maf_map_sensor',
  'ignition_key_ecu_set',
  // 10. Fuel System & Filters (fuel delivery & engine filters)
  'fuel_pump',
  'fuel_rail',
  'fuel_injectors',
  'oil_filter',
  'air_filter',
  'fuel_filter'
]));

function definePart(categoryId, id, nameAr, nameEn, positionType = 'none', options = {}) {
  return Object.freeze({
    id,
    category_id: categoryId,
    name_ar: nameAr,
    name_en: nameEn,
    position_type: positionType,
    omit_set_option: Boolean(options.omit_set_option),
    included_components: Object.freeze(Array.isArray(options.included_components) ? options.included_components : []),
    is_consumable: Boolean(options.is_consumable),
    requires_engine_cc: options.requires_engine_cc !== undefined
      ? Boolean(options.requires_engine_cc)
      : ENGINE_CC_SENSITIVE_PART_IDS.has(id),
    search_aliases: Object.freeze(Array.isArray(options.search_aliases) ? options.search_aliases : [])
  });
}

const RAW_CATALOG_CATEGORIES = [
  {
    id: 'engine_transmission_drivetrain',
    name_ar: 'محرك وفتيس ونقل حركة',
    name_en: 'Engine, Transmission & Drivetrain',
    aliases: ['محرك', 'موتور', 'فتيس', 'ناقل الحركة', 'جير', 'engine', 'transmission', 'drivetrain', 'gearbox'],
    parts: [
      definePart('engine_transmission_drivetrain', 'complete_engine', 'موتور كامل', 'Complete Engine', 'none', {
        search_aliases: ['محرك كامل', 'ماكينة كاملة', 'موتور', 'engine assembly']
      }),
      definePart('engine_transmission_drivetrain', 'short_block', 'شورت بلوك', 'Short Block', 'none', {
        search_aliases: ['بلوك موتور', 'بلوك سلندر', 'engine block', 'short block']
      }),
      definePart('engine_transmission_drivetrain', 'cylinder_head', 'وش سلندر', 'Cylinder Head', 'none', {
        search_aliases: ['رأس سلندر', 'راس سلندر', 'cylinder head']
      }),
      definePart('engine_transmission_drivetrain', 'oil_pan', 'كارتيرة زيت', 'Oil Pan', 'none', {
        search_aliases: ['كارتير زيت', 'كارتيرة', 'حوض زيت', 'oil sump', 'oil pan']
      }),
      definePart('engine_transmission_drivetrain', 'engine_mounts', 'قواعد موتور', 'Engine Mounts', 'none', {
        search_aliases: ['كراسي موتور', 'كرسي موتور', 'قاعدة موتور', 'motor mounts', 'engine mount']
      }),
      definePart('engine_transmission_drivetrain', 'automatic_transmission', 'فتيس أوتوماتيك', 'Automatic Transmission', 'none', {
        search_aliases: ['جير أوتوماتيك', 'جيربوكس أوتوماتيك', 'ناقل حركة أوتوماتيك', 'auto gearbox', 'at transmission']
      }),
      definePart('engine_transmission_drivetrain', 'manual_transmission', 'فتيس عادة', 'Manual Transmission', 'none', {
        search_aliases: ['جير مانيوال', 'فتيس مانيوال', 'جير عادة', 'manual gearbox', 'mt transmission']
      }),
      definePart('engine_transmission_drivetrain', 'manifold', 'منافولد', 'Manifold', 'none', {
        search_aliases: ['مانيفولد', 'منافولد سحب', 'منافولد عادم', 'فرن عادم', 'intake manifold', 'exhaust manifold']
      }),
      definePart('engine_transmission_drivetrain', 'throttle_body', 'بوابة منافولد', 'Throttle Body', 'none', {
        search_aliases: ['بوابة هواء', 'بوابة بنزين', 'ثروتل', 'throttle body', 'throttle valve']
      }),
      definePart('engine_transmission_drivetrain', 'carburetor', 'كربراتير', 'Carburetor', 'none', {
        search_aliases: ['كاربراتير', 'كربراتور', 'carburettor', 'carburetor']
      }),
      definePart('engine_transmission_drivetrain', 'timing_belt', 'سير كاتينة', 'Timing Belt', 'none', {
        is_consumable: true,
        search_aliases: ['طقم كاتينة', 'جنزير كاتينة', 'كاتينة', 'timing belt', 'timing chain']
      }),
      definePart('engine_transmission_drivetrain', 'turbocharger', 'تيربو', 'Turbocharger', 'none', {
        search_aliases: ['توربو', 'شاحن تيربو', 'turbo', 'turbocharger']
      }),
      definePart('engine_transmission_drivetrain', 'oil_pump', 'طلمبة زيت', 'Oil Pump', 'none', {
        search_aliases: ['طرمبة زيت', 'مضخة زيت', 'oil pump']
      }),
      definePart('engine_transmission_drivetrain', 'clutch_kit', 'طقم دبرياج (ديسك وأسطوانة)', 'Clutch Kit (Disc & Pressure Plate)', 'none', {
        search_aliases: ['طقم دبرياج', 'ديسك وأسطوانة', 'دبرياج', 'اسطوانة دبرياج', 'clutch kit', 'clutch disc']
      }),
      definePart('engine_transmission_drivetrain', 'driveshaft', 'عمود كردان', 'Driveshaft', 'none', {
        search_aliases: ['كردان', 'عمود نقل حركة', 'propeller shaft', 'driveshaft']
      }),
      definePart('engine_transmission_drivetrain', 'complete_differential', 'دفرنسيل كامل', 'Complete Differential', 'none', {
        search_aliases: ['ديفرنس', 'دفرنسيل', 'دفرنس', 'differential assembly']
      }),
      definePart('engine_transmission_drivetrain', 'differential_crown_pinion', 'كارونة', 'Differential Ring & Pinion', 'none', {
        search_aliases: ['كرونة', 'كارونة دفرنسيل', 'ring and pinion', 'crown wheel']
      }),
      definePart('engine_transmission_drivetrain', 'air_filter_housing', 'عمة هواء', 'Air Filter Housing / Intake Box', 'none', {
        search_aliases: ['عمة هوا', 'علبة فلتر هواء', 'علبة فلتر هوا', 'بوكس فلتر هواء', 'air filter housing', 'intake box', 'air box']
      }),
      definePart('engine_transmission_drivetrain', 'camshaft', 'عمود كامات', 'Camshaft', 'none', {
        search_aliases: ['كامات', 'عمود كامة', 'كامة', 'عمود الكامات', 'camshaft', 'cam shaft']
      }),
      definePart('engine_transmission_drivetrain', 'flywheel', 'تيرس فولام', 'Flywheel', 'none', {
        search_aliases: ['فولام دبرياج', 'ترس فولام', 'فولام', 'فلايويل', 'حدافة', 'طارة دبرياج', 'flywheel', 'clutch flywheel']
      }),
      definePart('engine_transmission_drivetrain', 'torque_converter', 'كونفرتر / قربة فتيس أوتوماتيك', 'Torque Converter', 'none', {
        search_aliases: ['كونفرتر / طنجرة فتيس أوتوماتيك', 'كونفرتر', 'قربة فتيس أوتوماتيك', 'قربة فتيس', 'طنجرة فتيس', 'طنجرة فتيس أوتوماتيك', 'طنجرة', 'تورك كونفرتر', 'torque converter']
      }),
      definePart('engine_transmission_drivetrain', 'catalytic_converter', 'علبة بيئة', 'Catalytic Converter', 'none', {
        search_aliases: ['كاتاليزر', 'كتاليزر', 'دبة بيئة', 'فلتر بيئة', 'علبة البيئة', 'catalytic converter', 'cat converter']
      }),
      definePart('engine_transmission_drivetrain', 'muffler', 'شكمان كامل', 'Muffler', 'none', {
        search_aliases: ['علبة شكمان', 'شكمان', 'دبة شكمان', 'علبة عادم', 'كاتم صوت', 'muffler', 'exhaust muffler', 'silencer']
      })
    ]
  },
  {
    id: 'suspension_steering',
    name_ar: 'عفشة ودركسيون',
    name_en: 'Suspension & Steering',
    aliases: ['عفشة', 'دركسيون', 'توجيه', 'تعليق', 'suspension', 'steering'],
    parts: [
      definePart('suspension_steering', 'steering_rack', 'اسكترا', 'Steering Rack', 'none', {
        search_aliases: ['إسكترا', 'اسكترا دركسيون', 'جريدة دركسيون', 'دركسيون (جريدة)', 'steering rack']
      }),
      definePart('suspension_steering', 'power_steering_pump', 'طلمبة زيت باور', 'Power Steering Pump', 'none', {
        search_aliases: ['طرمبة باور', 'طرمبة دركسيون', 'طلمبة باور', 'طلمبة زيت باور', 'power steering pump']
      }),
      definePart('suspension_steering', 'steering_column', 'عمود دركسيون', 'Steering Column', 'none', {
        search_aliases: ['عمود توجيه', 'steering column', 'steering shaft']
      }),
      definePart('suspension_steering', 'complete_steering_column', 'قطمة دركسيون كاملة', 'Complete Steering Column Assembly', 'none', {
        search_aliases: ['قطمة دركسيون', 'قطمة', 'steering column assembly']
      }),
      definePart('suspension_steering', 'power_steering_reservoir', 'خزنة زيت باور', 'Power Steering Reservoir', 'none', {
        search_aliases: ['خزنة باور', 'قربة زيت باور', 'خزان زيت باور', 'خزنة دركسيون', 'دودة دركسيون', 'علبة دركسيون', 'power steering reservoir', 'steering reservoir', 'steering_gearbox', 'steering gearbox']
      }),
      definePart('suspension_steering', 'steering_shaft_u_joint', 'صليبة عمود دركسيون', 'Steering Shaft U-Joint', 'none', {
        search_aliases: ['صليبة دركسيون', 'صليبة عمود توجيه', 'وصلة عمود دركسيون', 'steering shaft u-joint', 'steering u-joint', 'steering coupler']
      }),
      definePart('suspension_steering', 'complete_strut_assembly', 'مساعد كامل (بالسوستة والبطاحة)', 'Complete Strut Assembly', 'left_right', {
        search_aliases: ['مساعد كامل', 'strut assembly', 'مساعد بالسوستة', 'كويل أوفر']
      }),
      definePart('suspension_steering', 'complete_knuckle_strut_assembly', 'ركبة كاملة - مساعد + سوستة + بطاحة + صرة + طنبورة', 'Complete Knuckle/Strut Assembly', 'left_right', {
        search_aliases: ['ركبة كاملة', 'ركبة عفشة كاملة', 'ركبة أمامية كاملة', 'ركبة', 'complete knuckle strut assembly', 'knuckle assembly']
      }),
      definePart('suspension_steering', 'shock_absorber', 'مساعد', 'Shock Absorber', '4_corners', {
        search_aliases: ['مساعدين', 'مساعد سيارة', 'shock', 'strut', 'damper']
      }),
      definePart('suspension_steering', 'coil_spring', 'سوستة', 'Coil Spring', '4_corners', {
        search_aliases: ['سوست', 'ياي', 'يايات', 'coil spring', 'suspension spring']
      }),
      definePart('suspension_steering', 'strut_mount', 'بطاحة', 'Strut Mount', '4_corners', {
        search_aliases: ['بطاحات', 'قاعدة مساعد', 'كرسي مساعد', 'strut mount', 'top mount']
      }),
      definePart('suspension_steering', 'control_arm', 'مقص', 'Control Arm', '4_corners', {
        search_aliases: ['مقصات', 'مقص عفشة', 'ذراع تعليق', 'control arm', 'wishbone', 'lower arm']
      }),
      definePart('suspension_steering', 'wheel_hub', 'سرة', 'Wheel Hub & Bearing', '4_corners', {
        search_aliases: ['سرة عجل', 'صرة', 'صرة عجل', 'رولمان بلي عجل', 'كورة عجل', 'بيلي عجل', 'wheel hub', 'hub bearing']
      }),
      definePart('suspension_steering', 'sway_bar_link', 'تيش ميزان', 'Sway Bar Link', '4_corners', {
        search_aliases: ['تيش', 'مسمار توازن', 'مسمار ميزان', 'stabilizer link', 'sway bar link', 'end link']
      }),
      definePart('suspension_steering', 'subframe', 'قنطرة', 'Subframe', 'front_rear', {
        search_aliases: ['قنطرة موتور', 'قنطرة أمامية', 'قنطرة خلفية', 'كمرة أمامية', 'كمرة', 'subframe', 'crossmember']
      }),
      definePart('suspension_steering', 'sway_bar', 'ميزان', 'Sway Bar', 'front_rear', {
        search_aliases: ['عمود توازن', 'عمود ميزان', 'استابلايزر', 'stabilizer bar', 'anti-roll bar', 'sway bar']
      }),
      definePart('suspension_steering', 'cv_axle', 'كوبلن', 'CV Axle', 'left_right', {
        search_aliases: ['كبالن', 'كوبلن داخلي', 'كوبلن خارجي', 'cv joint', 'cv axle', 'half shaft']
      }),
      definePart('suspension_steering', 'tie_rod_ends', 'بارات دركسيون', 'Tie Rod Ends', 'left_right', {
        search_aliases: ['بارة دركسيون', 'بارات', 'بارات طرف', 'مفصلات', 'روتيلات', 'tie rod', 'tie rod end']
      })
    ]
  },
  {
    id: 'brakes',
    name_ar: 'فرامل',
    name_en: 'Brakes',
    aliases: ['فرامل', 'مكابح', 'brakes', 'brake system'],
    parts: [
      definePart('brakes', 'brake_booster', 'سيرفو فرامل', 'Brake Booster', 'none', {
        search_aliases: ['سيرفو', 'هيدروفاك', 'brake booster', 'vacuum booster']
      }),
      definePart('brakes', 'brake_master_cylinder', 'ماستر فرامل', 'Brake Master Cylinder', 'none', {
        search_aliases: ['ماستر عمومي', 'طرمبة فرامل', 'master cylinder', 'brake master']
      }),
      definePart('brakes', 'abs_unit', 'جهاز / وحدة ABS', 'ABS Module / Pump Unit', 'none', {
        search_aliases: ['ABS', 'abs', 'وحدة ABS', 'جهاز ABS', 'مضخة ABS', 'موتور ABS', 'abs unit', 'abs pump', 'abs hydraulic unit']
      }),
      definePart('brakes', 'handbrake_lever', 'عصاية فرامل يد', 'Handbrake Lever', 'none', {
        search_aliases: ['فرامل يد', 'يد فرامل', 'ذراع فرامل يد', 'هاند بريك', 'handbrake lever', 'parking brake lever', 'handbrake']
      }),
      definePart('brakes', 'brake_rotor', 'طنبورة', 'Brake Rotor', '4_corners', {
        search_aliases: ['طنابير', 'ديسك فرامل', 'دسكات فرامل', 'brake disc', 'brake rotor']
      }),
      definePart('brakes', 'brake_caliper', 'كاليبر فرامل', 'Brake Caliper', '4_corners', {
        search_aliases: ['كاليبر', 'خزنة فرامل', 'brake caliper', 'caliper']
      }),
      definePart('brakes', 'abs_wheel_speed_sensor', 'حساس ABS', 'ABS Wheel Speed Sensor', 'none', {
        search_aliases: ['حساس سرعة العجل', 'حساس فرامل ABS', 'سنسور ABS', 'abs sensor', 'abs wheel speed sensor', 'wheel speed sensor']
      }),
      definePart('brakes', 'brake_pads', 'تيل فرامل', 'Brake Pads', 'front_rear', {
        is_consumable: true,
        search_aliases: ['تيل', 'فحمات فرامل', 'تيل طنابير', 'brake pads', 'brake shoes']
      })
    ]
  },
  {
    id: 'cooling_system',
    name_ar: 'دورة مياه وتبريد',
    name_en: 'Cooling System',
    aliases: ['رديتير وتبريد', 'تبريد', 'دورة مياه', 'رادياتير', 'cooling', 'radiator'],
    parts: [
      definePart('cooling_system', 'radiator', 'رادياتير', 'Radiator', 'none', {
        search_aliases: ['رديتير', 'ريداتير', 'radiator']
      }),
      definePart('cooling_system', 'radiator_fan', 'مروحة رادياتير', 'Radiator Fan', 'none', {
        search_aliases: ['مروحة تبريد', 'موتور مروحة الرادياتير', 'مروحة كاملة', 'radiator fan', 'cooling fan']
      }),
      definePart('cooling_system', 'coolant_expansion_tank', 'قربة مياه رادياتير', 'Coolant Expansion Tank', 'none', {
        search_aliases: ['قربة مياه', 'خزان مياه', 'قربة رديتير', 'coolant reservoir', 'expansion tank']
      }),
      definePart('cooling_system', 'washer_reservoir', 'قربة مساحات', 'Windshield Washer Reservoir', 'none', {
        search_aliases: ['خزان مساحات', 'قربة مياه مساحات', 'washer tank', 'washer reservoir']
      }),
      definePart('cooling_system', 'radiator_hoses', 'خراطيم مياه', 'Radiator Hoses', 'none', {
        search_aliases: ['خرطوم مياه', 'خرطوم رادياتير', 'خراطيم تبريد', 'coolant hoses', 'radiator hose']
      }),
      definePart('cooling_system', 'water_pump', 'طلمبة مياه', 'Water Pump', 'none', {
        search_aliases: ['طرمبة مياه', 'مضخة مياه', 'water pump']
      }),
      definePart('cooling_system', 'cooler', 'كولر (مبرد زيت / إنتركولر)', 'Oil Cooler / Intercooler', 'none', {
        search_aliases: ['كولر', 'كولر زيت', 'مبرد زيت', 'إنتركولر', 'انتركولر', 'oil cooler', 'intercooler']
      }),
      definePart('cooling_system', 'coolant_temp_sensor', 'حساس حرارة', 'Coolant Temperature Sensor', 'none', {
        search_aliases: ['حساس حرارة مياه', 'حساس حرارة موتور', 'سنسور حرارة', 'coolant temperature sensor', 'coolant temp sensor', 'temperature sensor', 'ect sensor']
      })
    ]
  },
  {
    id: 'air_conditioning',
    name_ar: 'تكييف',
    name_en: 'Air Conditioning',
    aliases: ['تكييف', 'مكيف', 'فريون', 'ac', 'air conditioning', 'hvac'],
    parts: [
      definePart('air_conditioning', 'ac_compressor', 'كباس تكييف', 'A/C Compressor', 'none', {
        search_aliases: ['كمبروسر تكييف', 'كمبروسر', 'كباس', 'ac compressor', 'compressor']
      }),
      definePart('air_conditioning', 'ac_compressor_bracket', 'قاعدة كباس', 'A/C Compressor Bracket', 'none', {
        search_aliases: ['قاعدة كمبروسر', 'حامل كباس', 'compressor bracket', 'ac bracket']
      }),
      definePart('air_conditioning', 'ac_condenser', 'سربنتينة فريون', 'A/C Condenser', 'none', {
        search_aliases: ['سربنتينة تكييف', 'كوندنسر', 'رديتير تكييف', 'ac condenser', 'condenser']
      }),
      definePart('air_conditioning', 'condenser_fan', 'مروحة سربنتينة', 'Condenser Fan', 'none', {
        search_aliases: ['مروحة تكييف خارجية', 'مروحة كوندنسر', 'condenser fan', 'ac fan']
      }),
      definePart('air_conditioning', 'receiver_drier', 'خزان فريون', 'Receiver Drier', 'none', {
        search_aliases: ['دراير', 'فلتر مجفف', 'علبة فريون', 'receiver drier', 'ac drier']
      }),
      definePart('air_conditioning', 'ac_evaporator', 'ثلاجة تكييف (كويل داخلي)', 'A/C Evaporator', 'none', {
        search_aliases: ['كويل تكييف', 'ثلاجة', 'ثلاجة تكييف', 'إيفابوريتور', 'evaporator', 'ac evaporator']
      }),
      definePart('air_conditioning', 'ac_blower_motor', 'مروحة تكييف داخلية (بلاور)', 'A/C Blower Motor', 'none', {
        search_aliases: ['بلاور', 'مروحة كويل', 'بلوور', 'موتور مروحة داخلية', 'blower', 'blower motor']
      }),
      definePart('air_conditioning', 'ac_lines', 'خراطيم تكييف', 'A/C Lines / Pipes', 'none', {
        search_aliases: ['ماسورة تكييف', 'خراطيم تكييف', 'مواسير فريون', 'لي تكييف', 'ac lines', 'ac pipes', 'a/c lines', 'ac hose']
      })
    ]
  },
  {
    id: 'electrical_controls',
    name_ar: 'كهرباء وكنترولات',
    name_en: 'Electrical & Control Units',
    aliases: ['كهرباء', 'كنترولات', 'كمبيوتر سيارات', 'بطاريات', 'مفاتيح', 'electrical', 'controls', 'ecu'],
    parts: [
      definePart('electrical_controls', 'starter_motor', 'مارش', 'Starter Motor', 'none', {
        search_aliases: ['سلف', 'موتور مارش', 'starter', 'starter motor']
      }),
      definePart('electrical_controls', 'alternator', 'دينامو', 'Alternator', 'none', {
        search_aliases: ['مولد كهرباء', 'دينمو', 'alternator']
      }),
      definePart('electrical_controls', 'spark_plugs', 'بوجيهات', 'Spark Plugs', 'none', {
        is_consumable: true,
        search_aliases: ['بوجيه', 'شمعات احتراق', 'بواجي', 'spark plugs', 'spark plug']
      }),
      definePart('electrical_controls', 'ignition_coil_pack', 'مبينة', 'Ignition Coil Pack', 'none', {
        search_aliases: ['بوبينة', 'موبينة', 'ignition coil pack', 'coil pack']
      }),
      definePart('electrical_controls', 'ignition_coil', 'كويل إشعال', 'Ignition Coil', 'none', {
        search_aliases: ['كويل', 'كويلات', 'كويل بوجيه', 'ignition coil']
      }),
      definePart('electrical_controls', 'spark_plug_wires', 'سلوك بوجيهات', 'Spark Plug Wires', 'none', {
        search_aliases: ['سلك بوجيهات', 'أسلاك بوجيهات', 'spark plug wires', 'ignition wires']
      }),
      definePart('electrical_controls', 'engine_control_unit', 'كنترول موتور', 'Engine Control Unit (ECU)', 'none', {
        search_aliases: ['كمبيوتر موتور', 'كمبيوتر العربية', 'اي سي يو', 'ecu', 'ecm', 'engine computer']
      }),
      definePart('electrical_controls', 'transmission_control_unit', 'كنترول فتيس', 'Transmission Control Unit (TCU)', 'none', {
        search_aliases: ['كمبيوتر فتيس', 'كمبيوتر الجير', 'tcu', 'tcm', 'transmission computer']
      }),
      definePart('electrical_controls', 'abs_control_module', 'كنترول ABS', 'ABS Control Module', 'none', {
        search_aliases: ['كمبيوتر ABS', 'عقل ABS', 'كنترول فرامل', 'abs control module', 'abs module', 'abs ecu']
      }),
      definePart('electrical_controls', 'airbag_control_module', 'كنترول إيرباج', 'Airbag Control Module', 'none', {
        search_aliases: ['كمبيوتر إيرباج', 'كنترول ايرباج', 'عقل إيرباج', 'وحدة إيرباج', 'airbag control module', 'airbag module', 'srs module', 'srs ecu']
      }),
      definePart('electrical_controls', 'engine_wiring_harness', 'ضفيرة موتور', 'Engine Wiring Harness', 'none', {
        search_aliases: ['ضفيرة كهرباء', 'ضفيرة محرك', 'engine harness', 'wiring harness']
      }),
      definePart('electrical_controls', 'complete_fuse_box', 'علبة فيوزات كاملة', 'Complete Fuse Box', 'none', {
        search_aliases: ['علبة فيوزات', 'فيوزات', 'علبة فيوزات موتور', 'علبة فيوزات صالون', 'fuse box', 'complete fuse box', 'junction box', 'bsi']
      }),
      definePart('electrical_controls', 'electronic_throttle_body', 'بوابة إلكترونية', 'Electronic Throttle Body', 'none', {
        search_aliases: ['بوابة كهرباء', 'بوابة هواء إلكترونية', 'ثروتل إلكتروني', 'electronic throttle body', 'drive by wire throttle']
      }),
      definePart('electrical_controls', 'distributor', 'أسبراتير', 'Distributor', 'none', {
        search_aliases: ['اسبراتير', 'اسبرتير', 'أسبراتير كهرباء', 'موزع شرارة', 'distributor', 'ignition distributor']
      }),
      definePart('electrical_controls', 'o2_sensor', 'حساس شكمان', 'O2 Sensor', 'none', {
        search_aliases: ['حساس أكسجين', 'حساس عادم', 'حساس بيئة', 'سنسور شكمان', 'o2 sensor', 'oxygen sensor', 'lambda sensor']
      }),
      definePart('electrical_controls', 'mass_air_flow_sensor', 'الإيرماس', 'Mass Air Flow', 'none', {
        search_aliases: ['حساس الإيرماس', 'حساس الايرماس', 'إيرماس', 'ايرماس', 'حساس اير ماس', 'mass air flow', 'mass air flow sensor', 'air mass sensor', 'airmass sensor']
      }),
      definePart('electrical_controls', 'maf_map_sensor', 'حساس هواء', 'MAF / MAP Sensor', 'none', {
        search_aliases: ['حساس هوا', 'حساس ماف', 'حساس ماب', 'إير فلو', 'اير فلو', 'maf sensor', 'map sensor', 'air flow sensor', 'mass air flow']
      }),
      definePart('electrical_controls', 'wiper_stalk_switch', 'ذراع مساحات داخلي (عصا)', 'Wiper Stalk Switch', 'none', {
        search_aliases: ['ذراع مساحات', 'عصا مساحات', 'كوموديتور مساحات', 'wiper switch', 'wiper stalk']
      }),
      definePart('electrical_controls', 'turn_signal_stalk_switch', 'ذراع إشارات', 'Turn Signal Stalk Switch', 'none', {
        search_aliases: ['ذراع نور وإشارات', 'كوموديتور', 'ذراع إشارة', 'turn signal switch', 'indicator stalk']
      }),
      definePart('electrical_controls', 'wiper_motor', 'موتور مساحات', 'Wiper Motor', 'none', {
        search_aliases: ['ماكينة مساحات', 'موتور مساحة', 'wiper motor']
      }),
      definePart('electrical_controls', 'washer_pump', 'موتور قربة مساحات', 'Windshield Washer Pump', 'none', {
        search_aliases: ['طلمبة قربة مساحات', 'موتور رشاشات مياه', 'washer pump']
      }),
      definePart('electrical_controls', 'ignition_switch', 'كونتاكت', 'Ignition Switch', 'none', {
        search_aliases: ['قفل كونتاكت', 'سوكت كونتاكت', 'طبلة كونتاكت', 'ignition switch', 'ignition lock']
      }),
      definePart('electrical_controls', 'immobilizer_key', 'إيموبليزر / مفتاح', 'Immobilizer / Key', 'none', {
        search_aliases: ['إيموبليزر', 'ايموبليزر', 'مفتاح مشفر', 'شريحة مفتاح', 'مفتاح سيارة', 'immobilizer', 'transponder key', 'car key']
      }),
      definePart('electrical_controls', 'ignition_key_ecu_set', 'طقم مفتاح وكونتاكت بالكنترول', 'Ignition Switch, Key & ECU Set', 'none', {
        search_aliases: ['طقم دوارة', 'طقم كونتاكت وكنترول', 'طقم كنترول ومفتاح', 'طقم إيموبليزر', 'ignition switch key ecu set', 'ecu immobilizer kit', 'lock set with ecu']
      }),
      definePart('electrical_controls', 'car_battery', 'بطارية', 'Car Battery', 'none', {
        is_consumable: true,
        search_aliases: ['بطارية سيارة', 'بطارية جافة', 'بطارية سائلة', 'battery', 'car battery']
      }),
      definePart('electrical_controls', 'battery_cable', 'كابل بطارية', 'Battery Cable', 'none', {
        search_aliases: ['كابلات بطارية', 'كابل موجب', 'كابل أرضي', 'battery cable']
      }),
      definePart('electrical_controls', 'battery_tray', 'قعدة بطارية', 'Battery Tray', 'none', {
        search_aliases: ['قاعدة بطارية', 'قواعد بطارية', 'حامل بطارية', 'battery tray']
      }),
      definePart('electrical_controls', 'window_regulator', 'ماكينة زجاج', 'Window Regulator', '4_corners', {
        search_aliases: ['ماكينة رفع الإزاز', 'موتور زجاج', 'موتور ازاز', 'موتور سلك الإزاز', 'رافعة إزاز', 'ماكينة إزاز', 'window regulator', 'window motor']
      }),
      definePart('electrical_controls', 'power_window_switch', 'زراير زجاج كهربائي', 'Power Window Switch', '4_corners', {
        search_aliases: ['مفتاح زجاج', 'زرار إزاز', 'لوحة زراير زجاج', 'window switch', 'power window switch']
      }),
      definePart('electrical_controls', 'door_lock_actuator', 'سنتر لوك / كالون باب كهرباء', 'Door Lock Actuator', '4_corners', {
        search_aliases: ['سنتر لوك', 'كالون باب كهرباء', 'موتور قفل باب', 'موتور سنتر لوك', 'موتور قفل مركزي', 'door lock actuator', 'central lock motor', 'power door lock']
      }),
      definePart('electrical_controls', 'cabin_wiring_harness', 'ضفيرة صالون', 'Cabin Wiring Harness', 'front_rear', {
        search_aliases: ['ضفيرة داخلية', 'ضفيرة تابلوه', 'cabin harness', 'interior wiring harness']
      })
    ]
  },
  {
    id: 'body_exterior',
    name_ar: 'صاج وأجزاء خارجية',
    name_en: 'Body & Exterior',
    aliases: ['صاج', 'صاج ودوكو', 'أجزاء خارجية', 'أبواب', 'هيكل', 'body', 'exterior'],
    parts: [
      definePart('body_exterior', 'front_half_cut', 'نص أمامي كامل', 'Complete Front Half Cut', 'none', {
        included_components: ['إكصدام', 'كبوت', 'شبكة', 'فوانيس', 'تابلوه', '2 رفرف'],
        search_aliases: ['نص أمامي كامل (شامل واجهة، فوانيس، تابلوه، عفشة)', 'نص أمامي', 'نص عربية', 'نصف أمامي', 'واجهة كاملة', 'front cut', 'half cut', 'nose cut']
      }),
      definePart('body_exterior', 'rear_half_cut', 'نص خلفي كامل', 'Complete Rear Half Cut', 'none', {
        included_components: ['إكصدام', 'فوانيس', 'شنطة خلفية / باب شنطة', 'رف سماعات خلفي'],
        search_aliases: ['نص خلفي', 'نصف خلفي', 'نص عربية خلفي', 'شنطة ورفارف خلفية', 'rear cut', 'rear half cut']
      }),
      definePart('body_exterior', 'front_grille', 'شبكة', 'Front Grille', 'none', {
        search_aliases: ['شبكة أمامية', 'جريل', 'شبكة إكصدام', 'grille', 'front grille']
      }),
      definePart('body_exterior', 'hood', 'كبوت', 'Hood', 'none', {
        search_aliases: ['غطاء محرك', 'غطاء كبوت', 'hood', 'bonnet']
      }),
      definePart('body_exterior', 'trunk_lid', 'شنطة خلفية / باب شنطة', 'Trunk Lid / Tailgate', 'none', {
        search_aliases: ['شنطة خلفية', 'باب شنطة', 'غطاء شنطة', 'شنطة', 'trunk lid', 'tailgate', 'boot lid', 'hatch']
      }),
      definePart('body_exterior', 'roof_panel', 'سقف', 'Roof Panel', 'none', {
        search_aliases: ['سقف صاج', 'سقف سيارة', 'سقف تقطيع', 'roof panel', 'car roof', 'roof skin']
      }),
      definePart('body_exterior', 'chassis_pillars', 'قوايم وسط', 'Chassis / Pillars', 'none', {
        search_aliases: ['شاسيه / قوايم', 'شاسيه', 'قوايم', 'قائم أمامي', 'قائم وسطي', 'قائم خلفي', 'فخد شاسيه', 'سلاح شاسيه', 'chassis', 'pillars']
      }),
      definePart('body_exterior', 'radiator_core_support', 'صدر صاج', 'Radiator Core Support', 'none', {
        search_aliases: ['صدر عربية', 'صدر رادياتير', 'واجهة صاج', 'core support', 'radiator support']
      }),
      definePart('body_exterior', 'hood_latch', 'كالون كبوت', 'Hood Latch', 'none', {
        search_aliases: ['قفل كبوت', 'لسان كبوت', 'hood latch', 'hood lock', 'bonnet latch']
      }),
      definePart('body_exterior', 'trunk_latch', 'كالون شنطة', 'Trunk Latch', 'none', {
        search_aliases: ['قفل شنطة', 'كالون باب شنطة', 'trunk latch', 'trunk lock', 'tailgate latch']
      }),
      definePart('body_exterior', 'engine_splash_shield', 'فبر وتصفيح أسفل المحرك', 'Engine Splash Shield', 'none', {
        search_aliases: ['تصفيح موتور', 'فبر أسفل الموتور', 'صاجة أسفل المحرك', 'مصفحة موتور', 'engine splash shield', 'underbody shield', 'skid plate']
      }),
      definePart('body_exterior', 'mud_flaps', 'طقم دلايات رفارف', 'Mud Flaps', 'none', {
        search_aliases: ['دلايات رفارف', 'دلاية رفرف', 'دلايات', 'كارتيرة رفرف', 'mud flaps', 'splash guards']
      }),
      definePart('body_exterior', 'door_shell', 'باب', 'Door', '4_corners', {
        search_aliases: ['باب سيارة', 'باب أمامي', 'باب خلفي', 'door', 'car door']
      }),
      definePart('body_exterior', 'door_handle_lock', 'مقبض قفل باب', 'Door Handle & Lock', '4_corners', {
        search_aliases: ['أوكر باب', 'أكرة باب', 'مقبض باب', 'قفل باب', 'كالون باب', 'door handle', 'door lock']
      }),
      definePart('body_exterior', 'door_hinge', 'مفصلة باب', 'Door Hinge', '4_corners', {
        search_aliases: ['مفصلة باب أمامي/خلفي يمين/شمال', 'مفصلات أبواب', 'مفصلة أبواب', 'door hinge', 'door hinges']
      }),
      definePart('body_exterior', 'door_quarter_glass', 'زجاج أبواب ومثلثات', 'Door & Quarter Glass', '4_corners', {
        search_aliases: ['زجاج باب', 'إزاز باب', 'مثلث زجاج', 'هواية زجاج', 'زجاج جانبي', 'door glass', 'quarter glass', 'side window glass']
      }),
      definePart('body_exterior', 'door_moldings', 'باكتات أبواب', 'Door Moldings', '4_corners', {
        search_aliases: ['باكتة باب', 'نيكل أبواب', 'جريدة باب', 'door molding', 'door trim']
      }),
      definePart('body_exterior', 'fender', 'رفرف', 'Fender', '4_corners', {
        search_aliases: ['رفارف', 'رفرف صاج', 'fender', 'wing']
      }),
      definePart('body_exterior', 'side_skirt', 'عتب جانبي', 'Side Skirts / Rocker Panels', '4_corners', {
        search_aliases: ['عتبة جانبية', 'عتب', 'عتب صاج', 'ركن سفلي', 'side skirt', 'side skirts', 'rocker panel', 'rocker panels']
      }),
      definePart('body_exterior', 'bumper', 'إكصدام', 'Bumper', 'front_rear', {
        search_aliases: ['اكصدام', 'صدام', 'إكصدام أمامي', 'إكصدام خلفي', 'bumper']
      }),
      definePart('body_exterior', 'bumper_valance', 'ستارة', 'Bumper Valance', 'front_rear', {
        omit_set_option: true,
        search_aliases: ['ستارة إكصدام', 'شفة إكصدام', 'دقن إكصدام', 'valance', 'bumper lip', 'apron']
      }),
      definePart('body_exterior', 'hood_hinge', 'مفصلة كبوت', 'Hood Hinge', 'left_right', {
        search_aliases: ['مفصلة كبوت يمين وشمال', 'مفصلات كبوت', 'hood hinge', 'hood hinges', 'bonnet hinge']
      }),
      definePart('body_exterior', 'trunk_hinge', 'مفصلة شنطة', 'Trunk Hinge', 'left_right', {
        search_aliases: ['مفصلات شنطة', 'مفصلة باب شنطة', 'trunk hinge', 'trunk hinges', 'tailgate hinge']
      }),
      definePart('body_exterior', 'exterior_wiper_arm', 'ذراع مساحات خارجي', 'Wiper Arm', 'left_right', {
        search_aliases: ['ذراع مساحة', 'دراع مساحات', 'مساحات خارجي', 'wiper arm']
      }),
      definePart('body_exterior', 'rims', 'جنوط', 'Rims', 'none', {
        requires_engine_cc: false,
        search_aliases: ['جنط', 'جنوط ألمنيوم', 'جنوط حديد', 'جنوط سبور', 'طقم جنوط', 'rims', 'rim', 'wheels', 'alloy wheels', 'wheel rim']
      })
    ]
  },
  {
    id: 'lights_mirrors',
    name_ar: 'فوانيس ومرايات',
    name_en: 'Lights & Mirrors',
    aliases: ['فوانيس', 'فوانيس وكشافات', 'مرايات', 'زجاج ومرايات', 'lights', 'mirrors', 'lighting'],
    parts: [
      definePart('lights_mirrors', 'interior_dome_light', 'فانوس صالون', 'Interior Dome Light', 'none', {
        search_aliases: ['لمبة صالون', 'إضاءة سقف', 'dome light', 'cabin light']
      }),
      definePart('lights_mirrors', 'rearview_mirror', 'مراية صالون', 'Rearview Mirror', 'none', {
        search_aliases: ['مراية داخلية', 'مراية وسط', 'rearview mirror', 'interior mirror']
      }),
      definePart('lights_mirrors', 'third_brake_light', 'فانوس ستوب علوي', 'Third Brake Light', 'none', {
        search_aliases: ['ستوب علوي', 'اسطوب علوي', 'فانوس فرامل ثالث', 'ضوء فرامل ثالث', 'فانوس ستوب', 'third brake light', 'high mount brake light']
      }),
      definePart('lights_mirrors', 'headlight', 'كشاف أمامي', 'Headlight', 'left_right', {
        search_aliases: ['فانوس أمامي', 'كشاف', 'فانوس', 'headlight', 'headlamp']
      }),
      definePart('lights_mirrors', 'fog_light', 'فوج لايت / فانوس شبورة', 'Fog Light', 'left_right', {
        search_aliases: ['فوج لايت', 'فانوس شبورة', 'كشاف شبورة', 'كشاف ضباب', 'فانوس ضباب', 'فوجات', 'fog light', 'fog lamp']
      }),
      definePart('lights_mirrors', 'taillight', 'فانوس خلفي', 'Taillight', 'left_right', {
        search_aliases: ['اسطوب', 'استوب خلفي', 'فانوس شنطة', 'كشاف خلفي', 'taillight', 'tail lamp']
      }),
      definePart('lights_mirrors', 'turn_signal_light', 'إشارة', 'Turn Signal Light', 'left_right', {
        search_aliases: ['فانوس إشارة', 'سيجنال', 'كشاف إشارة', 'turn signal', 'blinker']
      }),
      definePart('lights_mirrors', 'fender_side_marker', 'غماز رفرف', 'Fender Side Marker', 'left_right', {
        search_aliases: ['إشارة رفرف', 'غماز جانبي', 'فانوس جانبي', 'side marker', 'fender repeater']
      }),
      definePart('lights_mirrors', 'side_mirror', 'مراية باب', 'Side Mirror', 'left_right', {
        search_aliases: ['مراية جانبية', 'مرايات باب', 'مرايا', 'side mirror', 'wing mirror', 'door mirror']
      })
    ]
  },
  {
    id: 'interior_cabin',
    name_ar: 'صالون وداخلية',
    name_en: 'Interior & Cabin',
    aliases: ['صالون', 'داخلية', 'داخلية وتابلوه', 'إكسسوارات', 'interior', 'cabin'],
    parts: [
      definePart('interior_cabin', 'complete_dashboard', 'تابلوه كامل', 'Complete Dashboard', 'none', {
        search_aliases: ['تابلوه', 'طبلون', 'dashboard', 'dash panel']
      }),
      definePart('interior_cabin', 'instrument_cluster', 'عداد تابلوه', 'Instrument Cluster', 'none', {
        search_aliases: ['عداد', 'عدادات', 'عداد سرعة', 'instrument cluster', 'speedometer']
      }),
      definePart('interior_cabin', 'glove_box', 'درج تابلوه', 'Glove Box', 'none', {
        search_aliases: ['درج التابلوه', 'glove box', 'glove compartment']
      }),
      definePart('interior_cabin', 'steering_wheel', 'طارة دركسيون', 'Steering Wheel', 'none', {
        search_aliases: ['طارة', 'عجلة قيادة', 'طارة (دركسيون)', 'steering wheel']
      }),
      definePart('interior_cabin', 'steering_wheel_airbag', 'إيرباج طارة', 'Steering Wheel Airbag', 'none', {
        search_aliases: ['ايرباج طارة', 'إيرباج سائق', 'إيرباج', 'ايرباج', 'وسادة هوائية طارة', 'steering wheel airbag', 'driver airbag', 'airbag']
      }),
      definePart('interior_cabin', 'dashboard_airbag', 'إيرباج تابلوه', 'Dashboard Airbag', 'none', {
        search_aliases: ['ايرباج تابلوه', 'إيرباج راكب', 'وسادة هوائية تابلوه', 'dashboard airbag', 'passenger airbag']
      }),
      definePart('interior_cabin', 'center_console', 'كونسول وسطي كامل', 'Complete Center Console', 'none', {
        search_aliases: ['كونسول وسط', 'كونسول', 'كونسول وسطي', 'كونسول فتيس', 'center console', 'complete center console']
      }),
      definePart('interior_cabin', 'armrest', 'مخدع وسط (أرم رست)', 'Center Armrest', 'none', {
        search_aliases: ['مخدع وسط', 'أرم رست', 'مسند يد', 'ارم رست', 'armrest', 'center armrest']
      }),
      definePart('interior_cabin', 'gear_shifter', 'عصاية فتيس', 'Gear Shifter / Selector', 'none', {
        search_aliases: ['عصا فتيس', 'يد فتيس', 'شيفتر', 'ذراع فتيس', 'عصاية جير', 'gear shifter', 'gear selector', 'shift lever']
      }),
      definePart('interior_cabin', 'infotainment_radio', 'كاسيت / شاشة أصلية', 'Factory Radio / Infotainment Screen', 'none', {
        search_aliases: ['كاسيت أصلي', 'شاشة أصلية', 'كاسيت', 'شاشة سيارة', 'راديو أصلي', 'factory radio', 'infotainment screen', 'head unit', 'car stereo']
      }),
      definePart('interior_cabin', 'seat_set', 'طقم كراسي', 'Seat Set', 'none', {
        search_aliases: ['كراسي', 'مقاعد', 'صالون كامل', 'seats', 'seat set']
      }),
      definePart('interior_cabin', 'headliner', 'فرش سقف', 'Roof Headliner', 'none', {
        search_aliases: ['سقف داخلي', 'بطانة سقف', 'headliner', 'roof lining']
      }),
      definePart('interior_cabin', 'carpet_floor_mat', 'دواسة موكيت', 'Carpet Floor Mat', 'none', {
        search_aliases: ['موكيت أرضية', 'فرش أرضية', 'سجاد', 'carpet mat', 'floor carpet']
      }),
      definePart('interior_cabin', 'rubber_floor_mats', 'طقم دواسات كاوتش', 'Rubber Floor Mats Set', 'none', {
        search_aliases: ['دواسات كاوتش', 'دواسات', 'rubber mats', 'floor mats']
      }),
      definePart('interior_cabin', 'rear_parcel_shelf', 'رف سماعات خلفي', 'Rear Parcel Shelf', 'none', {
        search_aliases: ['رف كاست خلفي', 'رف شنطة', 'طبلية شنطة', 'parcel shelf', 'rear deck']
      }),
      definePart('interior_cabin', 'door_trim_panels', 'طقم فرش أبواب', 'Door Trim Panels Set', '4_corners', {
        search_aliases: ['فرش باب', 'فرش أبواب', 'بطانة باب', 'كارتيرة باب داخلية', 'door trim panel', 'door trim panels', 'door card', 'door panel']
      }),
      definePart('interior_cabin', 'seat_curtain_airbags', 'إيرباج كراسي / ستائر', 'Seat / Curtain Airbags', 'left_right', {
        search_aliases: ['ايرباج كراسي', 'إيرباج ستائر', 'ستائر إيرباج', 'إيرباج جانبي', 'seat airbag', 'curtain airbag', 'side airbag']
      }),
      definePart('interior_cabin', 'sun_visors', 'شماسات', 'Sun Visors', 'left_right', {
        search_aliases: ['شماسة', 'شماسات يمين وشمال', 'شماسة شمس', 'sun visor', 'sun visors']
      }),
      definePart('interior_cabin', 'seat_belt', 'حزام أمان', 'Seat Belt', 'left_right', {
        search_aliases: ['حزام', 'أحزمة أمان', 'seat belt', 'seatbelt']
      })
    ]
  },
  {
    id: 'fuel_filters',
    name_ar: 'دورة وقود وفلاتر',
    name_en: 'Fuel System & Filters',
    aliases: ['دورة وقود', 'نظام الوقود', 'زيوت وفلاتر', 'فلاتر', 'fuel', 'filters'],
    parts: [
      definePart('fuel_filters', 'fuel_tank', 'تانك بنزين', 'Fuel Tank', 'none', {
        search_aliases: ['خزان بنزين', 'خزان وقود', 'تانك وقود', 'fuel tank', 'gas tank']
      }),
      definePart('fuel_filters', 'fuel_pump', 'طلمبة بنزين', 'Fuel Pump', 'none', {
        search_aliases: ['طرمبة بنزين', 'مضخة بنزين', 'قلب طلمبة بنزين', 'fuel pump']
      }),
      definePart('fuel_filters', 'fuel_level_sender', 'عوامة بنزين', 'Fuel Level Sender', 'none', {
        search_aliases: ['عوامة تانك', 'حساس مستوى بنزين', 'fuel sender', 'fuel float']
      }),
      definePart('fuel_filters', 'fuel_rail', 'مسطرة رشاشات', 'Fuel Rail', 'none', {
        search_aliases: ['مسطرة بنزين', 'مسطرة إنجكشن', 'مسطرة بخاخات', 'fuel rail', 'injector rail']
      }),
      definePart('fuel_filters', 'fuel_injectors', 'رشاشات بنزين', 'Fuel Injectors', 'none', {
        search_aliases: ['رشاش بنزين', 'رشاشات وقود', 'بخاخات بنزين', 'إنجكتور', 'انجكتور', 'fuel injectors', 'fuel injector']
      }),
      definePart('fuel_filters', 'oil_filter', 'فلتر زيت', 'Oil Filter', 'none', {
        is_consumable: true,
        search_aliases: ['فلتر زيت موتور', 'oil filter']
      }),
      definePart('fuel_filters', 'air_filter', 'فلتر هواء', 'Air Filter', 'none', {
        is_consumable: true,
        search_aliases: ['فلتر هوا', 'فلتر هواء موتور', 'air filter']
      }),
      definePart('fuel_filters', 'fuel_filter', 'فلتر بنزين', 'Fuel Filter', 'none', {
        is_consumable: true,
        search_aliases: ['فلتر وقود', 'فلتر جاز', 'fuel filter']
      })
    ]
  }
];

export const CATALOG_CATEGORIES = Object.freeze(
  RAW_CATALOG_CATEGORIES.map((category) => Object.freeze({
    id: category.id,
    name_ar: category.name_ar,
    name_en: category.name_en,
    aliases: Object.freeze([...(category.aliases || [])]),
    parts: Object.freeze([...category.parts])
  }))
);

export const CATALOG_PARTS = Object.freeze(
  CATALOG_CATEGORIES.flatMap((category) =>
    category.parts.map((part) => Object.freeze({
      ...part,
      category_ar: category.name_ar,
      category_en: category.name_en
    }))
  )
);

function buildProductCategoriesMap(includeConsumables = SHOW_CONSUMABLES) {
  const map = {};
  for (const category of CATALOG_CATEGORIES) {
    map[category.name_ar] = category.parts
      .filter((part) => includeConsumables || !part.is_consumable)
      .map((part) => part.name_ar);
  }
  return map;
}

// Backward-compatible flat map of { [mainCategoryArabic]: string[] }
export const PRODUCT_CATEGORIES = Object.freeze(buildProductCategoriesMap(SHOW_CONSUMABLES));

// Fast lookup indices
const CATEGORY_BY_KEY = new Map();
const PART_BY_KEY = new Map();
const PART_BY_CAT_AND_KEY = new Map();

for (const category of CATALOG_CATEGORIES) {
  const catKeys = [category.id, category.name_ar, category.name_en, ...(category.aliases || [])];
  for (const key of catKeys) {
    const norm = normalizeLookup(key);
    if (norm && !CATEGORY_BY_KEY.has(norm)) {
      CATEGORY_BY_KEY.set(norm, category);
    }
  }
  for (const part of category.parts) {
    const enriched = CATALOG_PARTS.find((p) => p.id === part.id);
    const partKeys = [part.id, part.name_ar, part.name_en, ...(part.search_aliases || [])];
    for (const key of partKeys) {
      const norm = normalizeLookup(key);
      if (!norm) continue;
      const scopedKey = `${category.id}::${norm}`;
      if (!PART_BY_CAT_AND_KEY.has(scopedKey)) {
        PART_BY_CAT_AND_KEY.set(scopedKey, enriched);
      }
      if (!PART_BY_KEY.has(norm)) {
        PART_BY_KEY.set(norm, enriched);
      }
    }
  }
}

const POSITION_OPTION_BY_ID = new Map(ALL_POSITION_OPTIONS.map((opt) => [opt.id, opt]));

// Explicit legacy category -> new Main Category mapping (from previous 21-category taxonomy & legacy slugs)
export const LEGACY_CATEGORY_TO_CANONICAL = Object.freeze({
  'محرك': 'محرك وفتيس ونقل حركة',
  'ناقل الحركة (جير)': 'محرك وفتيس ونقل حركة',
  'سيور وجنازير': 'محرك وفتيس ونقل حركة',
  'عادم': 'محرك وفتيس ونقل حركة',
  'عفشة': 'عفشة ودركسيون',
  'إطارات': 'عفشة ودركسيون',
  'فرامل': 'فرامل',
  'رديتير وتبريد': 'دورة مياه وتبريد',
  'تكييف': 'تكييف',
  'كهرباء': 'كهرباء وكنترولات',
  'كمبيوتر سيارات': 'كهرباء وكنترولات',
  'بطاريات': 'كهرباء وكنترولات',
  'مفاتيح وريموتات': 'كهرباء وكنترولات',
  'صاج ودوكو': 'صاج وأجزاء خارجية',
  'أبواب وأقفال': 'صاج وأجزاء خارجية',
  'فوانيس وكشافات': 'فوانيس ومرايات',
  'زجاج ومرايات': 'فوانيس ومرايات',
  'داخلية وتابلوه': 'صالون وداخلية',
  'إكسسوارات وقطع بلاستيك': 'صالون وداخلية',
  'زيوت وفلاتر': 'دورة وقود وفلاتر',
  'نظام الوقود': 'دورة وقود وفلاتر',
  // Legacy English/slug IDs from older parts-search definitions
  'engine': 'محرك وفتيس ونقل حركة',
  'transmission': 'محرك وفتيس ونقل حركة',
  'steering-suspension': 'عفشة ودركسيون',
  'suspension': 'عفشة ودركسيون',
  'brakes': 'فرامل',
  'cooling': 'دورة مياه وتبريد',
  'ac': 'تكييف',
  'electrical': 'كهرباء وكنترولات',
  'body': 'صاج وأجزاء خارجية',
  'exterior-body': 'صاج وأجزاء خارجية',
  'lights': 'فوانيس ومرايات',
  'interior': 'صالون وداخلية',
  'fuel': 'دورة وقود وفلاتر',
  'filters': 'دورة وقود وفلاتر'
});

// Explicit legacy subcategory / directional string -> { category, subcategory, position }
const LEGACY_SUBCATEGORY_RULES = Object.freeze([
  { match: ['مساعدين أمامي', 'مساعد امامي', 'front shocks', 'front struts'], category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'front_set' },
  { match: ['مساعدين خلفي', 'مساعد خلفي', 'rear shocks', 'rear struts'], category: 'عفشة ودركسيون', subcategory: 'مساعد', position: 'rear_set' },
  { match: ['قاعدة مساعد', 'بطاحات'], category: 'عفشة ودركسيون', subcategory: 'بطاحة', position: null },
  { match: ['مقصات', 'مقص'], category: 'عفشة ودركسيون', subcategory: 'مقص', position: null },
  { match: ['كورة عجل (رولمان)', 'كورة عجل', 'رولمان بلي عجل', 'رولمان'], category: 'عفشة ودركسيون', subcategory: 'سرة', position: null },
  { match: ['مفصلات (روتيلات)', 'روتيلات', 'بارات'], category: 'عفشة ودركسيون', subcategory: 'بارات دركسيون', position: null },
  { match: ['سوست', 'يايات'], category: 'عفشة ودركسيون', subcategory: 'سوستة', position: null },
  { match: ['دركسيون (جريدة)', 'اسكترا', 'steering-rack'], category: 'عفشة ودركسيون', subcategory: 'اسكترا', position: null },
  { match: ['طرمبة دركسيون', 'طلمبة باور'], category: 'عفشة ودركسيون', subcategory: 'طلمبة زيت باور', position: null },
  { match: ['خزنة دركسيون', 'steering_gearbox'], category: 'عفشة ودركسيون', subcategory: 'خزنة زيت باور', position: null },
  { match: ['كمرة أمامية', 'قنطرة أمامية'], category: 'عفشة ودركسيون', subcategory: 'قنطرة', position: 'front' },
  { match: ['قنطرة خلفية'], category: 'عفشة ودركسيون', subcategory: 'قنطرة', position: 'rear' },
  { match: ['عمود توازن (استابلايزر) وأسطمبات', 'عمود توازن'], category: 'عفشة ودركسيون', subcategory: 'ميزان', position: null },
  { match: ['تيل فرامل أمامي', 'front brake pads'], category: 'فرامل', subcategory: 'تيل فرامل', position: 'front' },
  { match: ['تيل فرامل خلفي', 'تيل طنابير (فحمات خلفي)', 'rear brake pads'], category: 'فرامل', subcategory: 'تيل فرامل', position: 'rear' },
  { match: ['دسكات فرامل', 'طنابير'], category: 'فرامل', subcategory: 'طنبورة', position: null },
  { match: ['كاليبر'], category: 'فرامل', subcategory: 'كاليبر فرامل', position: null },
  { match: ['طرمبة فرامل (ماستر)'], category: 'فرامل', subcategory: 'ماستر فرامل', position: null },
  { match: ['سيرفو فرامل (هيدروفاك)'], category: 'فرامل', subcategory: 'سيرفو فرامل', position: null },
  { match: ['طقم كاتينة', 'جنزير كاتينة', 'شداد الكاتينة'], category: 'محرك وفتيس ونقل حركة', subcategory: 'سير كاتينة', position: null },
  { match: ['رأس سلندر (وش سلندر)', 'رأس سلندر'], category: 'محرك وفتيس ونقل حركة', subcategory: 'وش سلندر', position: null },
  { match: ['طرمبة زيت'], category: 'محرك وفتيس ونقل حركة', subcategory: 'طلمبة زيت', position: null },
  { match: ['مانيفولد (سحب / طرد)', 'مانيفولد عادم'], category: 'محرك وفتيس ونقل حركة', subcategory: 'منافولد', position: null },
  { match: ['كراسي موتور'], category: 'محرك وفتيس ونقل حركة', subcategory: 'قواعد موتور', position: null },
  { match: ['جير أوتوماتيك'], category: 'محرك وفتيس ونقل حركة', subcategory: 'فتيس أوتوماتيك', position: null },
  { match: ['جير مانيوال'], category: 'محرك وفتيس ونقل حركة', subcategory: 'فتيس عادة', position: null },
  { match: ['طقم دبرياج'], category: 'محرك وفتيس ونقل حركة', subcategory: 'طقم دبرياج (ديسك وأسطوانة)', position: null },
  { match: ['ديفرنس'], category: 'محرك وفتيس ونقل حركة', subcategory: 'دفرنسيل كامل', position: null },
  { match: ['طرمبة بنزين'], category: 'دورة وقود وفلاتر', subcategory: 'طلمبة بنزين', position: null },
  { match: ['فلتر هوا'], category: 'دورة وقود وفلاتر', subcategory: 'فلتر هواء', position: null },
  { match: ['كمبروسر تكييف', 'مغناطيس الكمبروسر', 'كلاتش الكمبروسر'], category: 'تكييف', subcategory: 'كباس تكييف', position: null },
  { match: ['كوندنسر (رديتير تكييف)', 'كوندنسر'], category: 'تكييف', subcategory: 'سربنتينة فريون', position: null },
  { match: ['دراير (فلتر مجفف)', 'دراير'], category: 'تكييف', subcategory: 'خزان فريون', position: null },
  { match: ['إيفابوريتور (ثلاجة)', 'إيفابوريتور'], category: 'تكييف', subcategory: 'ثلاجة تكييف (كويل داخلي)', position: null },
  { match: ['بلوور (موتور مروحة داخلية)', 'بلوور'], category: 'تكييف', subcategory: 'مروحة تكييف داخلية (بلاور)', position: null },
  { match: ['موتور مروحة الرادياتير', 'مروحة كاملة'], category: 'دورة مياه وتبريد', subcategory: 'مروحة رادياتير', position: null },
  { match: ['خزان مياه (طاسة)', 'خزان مياه'], category: 'دورة مياه وتبريد', subcategory: 'قربة مياه رادياتير', position: null },
  { match: ['خراطيم'], category: 'دورة مياه وتبريد', subcategory: 'خراطيم مياه', position: null },
  { match: ['كولر زيت'], category: 'دورة مياه وتبريد', subcategory: 'كولر (مبرد زيت / إنتركولر)', position: null },
  { match: ['فانوس أمامي', 'headlight', 'headlights'], category: 'فوانيس ومرايات', subcategory: 'كشاف أمامي', position: null },
  { match: ['فانوس خلفي', 'فانوس شنطة', 'taillight', 'taillights'], category: 'فوانيس ومرايات', subcategory: 'فانوس خلفي', position: null },
  { match: ['فانوس جانبي (سيجنال)', 'فانوس جانبي'], category: 'فوانيس ومرايات', subcategory: 'غماز رفرف', position: null },
  { match: ['مراية جانبية', 'إزاز مراية', 'side-mirror', 'mirror'], category: 'فوانيس ومرايات', subcategory: 'مراية باب', position: null },
  { match: ['إكصدام أمامي', 'front bumper'], category: 'صاج وأجزاء خارجية', subcategory: 'إكصدام', position: 'front' },
  { match: ['إكصدام خلفي', 'rear bumper'], category: 'صاج وأجزاء خارجية', subcategory: 'إكصدام', position: 'rear' },
  { match: ['شبكة أمامية (جريل)', 'شبكة أمامية'], category: 'صاج وأجزاء خارجية', subcategory: 'شبكة', position: null },
  { match: ['باب (أمامي / خلفي)'], category: 'صاج وأجزاء خارجية', subcategory: 'باب', position: null },
  { match: ['باب شنطة'], category: 'صاج وأجزاء خارجية', subcategory: 'شنطة خلفية / باب شنطة', position: null },
  { match: ['قفل باب', 'مقبض خارجي'], category: 'صاج وأجزاء خارجية', subcategory: 'مقبض قفل باب', position: null },
  { match: ['موتور قفل مركزي'], category: 'كهرباء وكنترولات', subcategory: 'سنتر لوك / كالون باب كهرباء', position: null },
  { match: ['بوبينة'], category: 'كهرباء وكنترولات', subcategory: 'مبينة', position: null },
  { match: ['بوجيهات وكويلات'], category: 'كهرباء وكنترولات', subcategory: 'بوجيهات', position: null },
  { match: ['مفاتيح الكهرباء (كوموديتور)'], category: 'كهرباء وكنترولات', subcategory: 'ذراع إشارات', position: null },
  { match: ['موتور سلك الإزاز', 'ماكينة رفع الإزاز', 'رافعة إزاز'], category: 'كهرباء وكنترولات', subcategory: 'ماكينة زجاج', position: null },
  { match: ['ضفيرة كهرباء'], category: 'كهرباء وكنترولات', subcategory: 'ضفيرة موتور', position: null },
  { match: ['كمبيوتر العربية (ECU)', 'كمبيوتر العربية'], category: 'كهرباء وكنترولات', subcategory: 'كنترول موتور', position: null },
  { match: ['كمبيوتر الجير'], category: 'كهرباء وكنترولات', subcategory: 'كنترول فتيس', position: null },
  { match: ['قفل كونتاكت (سوكت)'], category: 'كهرباء وكنترولات', subcategory: 'كونتاكت', position: null },
  { match: ['بطارية سائلة', 'بطارية جافة', 'بطارية AGM', 'بطارية ديب سايكل'], category: 'كهرباء وكنترولات', subcategory: 'بطارية', position: null },
  { match: ['كابلات تقوية'], category: 'كهرباء وكنترولات', subcategory: 'كابل بطارية', position: null },
  { match: ['قواعد بطارية'], category: 'كهرباء وكنترولات', subcategory: 'قعدة بطارية', position: null },
  { match: ['تابلوه'], category: 'صالون وداخلية', subcategory: 'تابلوه كامل', position: null },
  { match: ['كراسي'], category: 'صالون وداخلية', subcategory: 'طقم كراسي', position: null },
  { match: ['طارة (دركسيون)'], category: 'صالون وداخلية', subcategory: 'طارة دركسيون', position: null },
  { match: ['عداد'], category: 'صالون وداخلية', subcategory: 'عداد تابلوه', position: null },
  { match: ['دواسات'], category: 'صالون وداخلية', subcategory: 'طقم دواسات كاوتش', position: null },
  { match: ['سجاد'], category: 'صالون وداخلية', subcategory: 'دواسة موكيت', position: null },
  { match: ['أرم رست', 'ارم رست', 'مخدع وسط'], category: 'صالون وداخلية', subcategory: 'مخدع وسط (أرم رست)', position: null },
  { match: ['كونسول'], category: 'صالون وداخلية', subcategory: 'كونسول وسطي كامل', position: null }
]);

const LEGACY_SUB_LOOKUP = new Map();
for (const rule of LEGACY_SUBCATEGORY_RULES) {
  for (const term of rule.match) {
    const norm = normalizeLookup(term);
    if (norm && !LEGACY_SUB_LOOKUP.has(norm)) {
      LEGACY_SUB_LOOKUP.set(norm, rule);
    }
  }
}

const LEGACY_CAT_LOOKUP = new Map();
for (const [legacyKey, canonicalName] of Object.entries(LEGACY_CATEGORY_TO_CANONICAL)) {
  const norm = normalizeLookup(legacyKey);
  if (norm && !LEGACY_CAT_LOOKUP.has(norm)) {
    LEGACY_CAT_LOOKUP.set(norm, canonicalName);
  }
}

export function getCategoryRecord(categoryIdOrName) {
  const raw = String(categoryIdOrName ?? '').trim();
  if (!raw) return null;
  if (isOtherTaxonomyValue(raw)) return OTHER_CATEGORY_RECORD;
  const norm = normalizeLookup(raw);
  if (!norm) return null;
  if (CATEGORY_BY_KEY.has(norm)) {
    return CATEGORY_BY_KEY.get(norm);
  }
  const legacyCanonical = LEGACY_CAT_LOOKUP.get(norm);
  if (legacyCanonical) {
    return CATEGORY_BY_KEY.get(normalizeLookup(legacyCanonical)) || null;
  }
  return null;
}

export function getPartRecord(partIdOrName, categoryIdOrName = '') {
  const raw = String(partIdOrName ?? '').trim();
  if (!raw) return null;
  const category = categoryIdOrName ? getCategoryRecord(categoryIdOrName) : null;
  if (isOtherTaxonomyValue(raw)) {
    return category
      ? buildOtherPartRecord(category.id, category.name_ar, category.name_en)
      : DEFAULT_OTHER_PART_RECORD;
  }
  const norm = normalizeLookup(raw);
  if (!norm) return null;

  if (category) {
    const scoped = PART_BY_CAT_AND_KEY.get(`${category.id}::${norm}`);
    if (scoped) return scoped;
  }

  if (PART_BY_KEY.has(norm)) {
    return PART_BY_KEY.get(norm);
  }

  const legacyRule = LEGACY_SUB_LOOKUP.get(norm);
  if (legacyRule) {
    return PART_BY_KEY.get(normalizeLookup(legacyRule.subcategory)) || null;
  }

  return null;
}

export function getCategories({ includeConsumables = SHOW_CONSUMABLES, includeOther = false } = {}) {
  const list = CATALOG_CATEGORIES
    .filter((category) => includeConsumables || category.parts.some((part) => !part.is_consumable))
    .map((category) => category.name_ar);
  if (includeOther) list.push(OTHER_CATEGORY_NAME);
  return list;
}

export function getCategoryParts(categoryIdOrName, { includeConsumables = SHOW_CONSUMABLES, includeOther = false } = {}) {
  const category = getCategoryRecord(categoryIdOrName);
  if (!category) return [];
  const parts = category.parts.filter((part) => includeConsumables || !part.is_consumable);
  if (includeOther) {
    parts.push(buildOtherPartRecord(category.id, category.name_ar, category.name_en));
  }
  return parts;
}

export function getSubcategories(categoryIdOrName, { includeConsumables = SHOW_CONSUMABLES, includeOther = false } = {}) {
  return getCategoryParts(categoryIdOrName, { includeConsumables, includeOther }).map((part) => part.name_ar);
}

export function isValidCategory(category) {
  const raw = String(category ?? '').trim();
  if (!raw) return false;
  if (isOtherTaxonomyValue(raw)) return true;
  return Object.prototype.hasOwnProperty.call(PRODUCT_CATEGORIES, raw);
}

export function isValidSubcategory(category, subcategory, { includeConsumables = SHOW_CONSUMABLES } = {}) {
  const rawCat = String(category ?? '').trim();
  const rawSub = String(subcategory ?? '').trim();
  if (!rawCat || !rawSub) return false;
  if (!isValidCategory(rawCat)) return false;
  if (isOtherTaxonomyValue(rawSub)) return true;
  const subs = getSubcategories(rawCat, { includeConsumables });
  return subs.includes(rawSub);
}

export function isConsumablePart(partIdOrName, categoryIdOrName = '') {
  const part = getPartRecord(partIdOrName, categoryIdOrName);
  if (part) return Boolean(part.is_consumable);
  const norm = normalizeLookup(partIdOrName);
  if (!norm) return false;
  for (const entry of PART_TEXT_MATCHERS_BY_LENGTH) {
    if (norm === entry.term || norm.includes(entry.term)) {
      return Boolean(entry.part.is_consumable);
    }
  }
  return false;
}

const PART_TEXT_MATCHERS_BY_LENGTH = Object.freeze(
  CATALOG_PARTS
    .flatMap((part) => {
      const terms = [part.name_ar, part.name_en, ...(part.search_aliases || [])]
        .map((t) => normalizeLookup(t))
        .filter((t) => t.length >= 3);
      return [...new Set(terms)].map((term) => ({ term, part }));
    })
    .sort((a, b) => b.term.length - a.term.length)
);

/**
 * Returns true if the specified part's fitment is affected by Engine Displacement (CC).
 * Works with canonical part IDs, Arabic/English names, legacy aliases, or free-text part titles.
 */
export function isPartEngineCCSensitive(partIdOrName, categoryIdOrName = '') {
  const raw = String(partIdOrName ?? '').trim();
  if (!raw) return false;
  const direct = getPartRecord(raw, categoryIdOrName);
  if (direct) return Boolean(direct.requires_engine_cc);

  // Fallback for free-text titles like "موتور كورولا 2018" or "بوابة منافولد لانسر":
  // match longest canonical term first so "موتور مساحات" resolves to wiper_motor (false), not complete_engine (true).
  const norm = normalizeLookup(raw);
  if (!norm) return false;
  for (const entry of PART_TEXT_MATCHERS_BY_LENGTH) {
    if (norm === entry.term || norm.includes(entry.term)) {
      return Boolean(entry.part.requires_engine_cc);
    }
  }
  return false;
}

/**
 * Resolves the canonical part record from a listing object or free-text query if possible,
 * returning whether Engine CC affects fitment for that listing.
 */
export function isListingEngineCCSensitive(listing) {
  if (!listing || typeof listing !== 'object') return false;
  const cat = listing.category || '';
  const sub = listing.subcategory || '';
  if (sub) {
    const direct = getPartRecord(sub, cat);
    if (direct) return Boolean(direct.requires_engine_cc);
    const resolved = resolveLegacyCategoryAndPart(cat, sub);
    const resPart = resolved.subcategory ? getPartRecord(resolved.subcategory, resolved.category) : null;
    if (resPart) return Boolean(resPart.requires_engine_cc);
  }
  const partName = listing.partName || listing.part_name || '';
  if (partName) {
    return isPartEngineCCSensitive(partName, cat);
  }
  return false;
}

export function getEngineCCSensitiveParts({ includeConsumables = SHOW_CONSUMABLES } = {}) {
  return CATALOG_PARTS.filter((part) => part.requires_engine_cc && (includeConsumables || !part.is_consumable));
}

export function getPartPositionType(partIdOrName, categoryIdOrName = '') {
  const part = getPartRecord(partIdOrName, categoryIdOrName);
  return part?.position_type || POSITION_TYPES.NONE;
}

export function getPositionOptions(positionType, { omitSetOption = false } = {}) {
  if (!positionType || positionType === POSITION_TYPES.NONE) return [];
  const preset = POSITION_PRESETS[positionType];
  if (!Array.isArray(preset)) return [];
  if (!omitSetOption) return [...preset];
  return preset.filter((opt) => opt.id !== 'full_set' && opt.id !== 'pair');
}

export function getPartPositionOptions(partIdOrName, categoryIdOrName = '') {
  const part = getPartRecord(partIdOrName, categoryIdOrName);
  if (!part || !part.position_type || part.position_type === POSITION_TYPES.NONE) return [];
  return getPositionOptions(part.position_type, { omitSetOption: Boolean(part.omit_set_option) });
}

export function getPartIncludedComponents(partIdOrName, categoryIdOrName = '') {
  const part = getPartRecord(partIdOrName, categoryIdOrName);
  return Array.isArray(part?.included_components) ? [...part.included_components] : [];
}

export function getPositionLabel(positionId, lang = 'ar') {
  const id = String(positionId ?? '').trim();
  if (!id) return '';
  const option = POSITION_OPTION_BY_ID.get(id);
  if (!option) return '';
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');
  return isEn ? option.en : option.ar;
}

export function normalizePositionValue(rawPosition, positionType = '') {
  const raw = String(rawPosition ?? '').trim();
  if (!raw) return null;
  if (positionType === POSITION_TYPES.NONE) return null;

  const norm = normalizeLookup(raw);
  if (!norm || norm === 'none' || norm === 'null' || norm === 'لا يوجد' || norm === 'بدون') {
    return null;
  }

  const candidateOptions = positionType && POSITION_PRESETS[positionType]
    ? POSITION_PRESETS[positionType]
    : ALL_POSITION_OPTIONS;

  for (const option of candidateOptions) {
    if (normalizeLookup(option.id) === norm) return option.id;
    if (normalizeLookup(option.ar) === norm) return option.id;
    if (normalizeLookup(option.en) === norm) return option.id;
    if (option.aliases.some((alias) => normalizeLookup(alias) === norm)) {
      return option.id;
    }
  }

  // Handle cross-preset shorthand mappings when a specific positionType is requested
  if (positionType === POSITION_TYPES.FOUR_CORNERS) {
    if (norm === 'امامي' || norm === 'front') return 'front_set';
    if (norm === 'خلفي' || norm === 'rear') return 'rear_set';
  } else if (positionType === POSITION_TYPES.FRONT_REAR) {
    if (norm === 'طقم امامي' || norm === 'front set') return 'front';
    if (norm === 'طقم خلفي' || norm === 'rear set') return 'rear';
  } else if (positionType === POSITION_TYPES.LEFT_RIGHT) {
    if (norm === 'طقم كامل' || norm === 'full set' || norm === 'طقم') return 'pair';
  }

  return null;
}

export function isValidPositionForPart(partIdOrName, positionValue, categoryIdOrName = '') {
  const positionType = getPartPositionType(partIdOrName, categoryIdOrName);
  if (positionType === POSITION_TYPES.NONE) {
    return positionValue === null || positionValue === undefined || String(positionValue).trim() === '';
  }
  const normalized = normalizePositionValue(positionValue, positionType);
  if (!normalized) return false;
  return POSITION_PRESETS[positionType].some((opt) => opt.id === normalized);
}

export function formatPartWithPosition(partName, positionId, lang = 'ar') {
  const cleanPart = String(partName ?? '').trim();
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');
  const partRec = cleanPart ? getPartRecord(cleanPart) : null;
  const localizedPart = partRec ? (isEn ? partRec.name_en : partRec.name_ar) : cleanPart;
  const posLabel = getPositionLabel(positionId, lang);
  if (!localizedPart) return posLabel;
  if (!posLabel) return localizedPart;
  return `${localizedPart} - ${posLabel}`;
}

/**
 * Smart Set Matching: given a directional part's position_type and a buyer's
 * target position filter, returns compatible set position IDs in priority order.
 */
export function getCompatibleSetPositions(positionType, targetPosition) {
  const target = normalizePositionValue(targetPosition, positionType) || String(targetPosition ?? '').trim();
  if (!target || !positionType || positionType === POSITION_TYPES.NONE) return [];

  if (positionType === POSITION_TYPES.FOUR_CORNERS) {
    if (target === 'front_right' || target === 'front_left') {
      return ['front_set', 'full_set'];
    }
    if (target === 'rear_right' || target === 'rear_left') {
      return ['rear_set', 'full_set'];
    }
    if (target === 'front_set' || target === 'rear_set') {
      return ['full_set'];
    }
    return [];
  }

  if (positionType === POSITION_TYPES.FRONT_REAR) {
    if (target === 'front' || target === 'rear') {
      return ['full_set'];
    }
    return [];
  }

  if (positionType === POSITION_TYPES.LEFT_RIGHT) {
    if (target === 'right' || target === 'left') {
      return ['pair'];
    }
    return [];
  }

  return [];
}

/**
 * Resolves potentially legacy category / subcategory / position strings to the
 * canonical 2-level catalog while preserving unrecognized custom values safely.
 */
export function resolveLegacyCategoryAndPart(rawCategory = '', rawSubcategory = '', rawPosition = '') {
  const catTrim = String(rawCategory ?? '').trim();
  const subTrim = String(rawSubcategory ?? '').trim();
  const posTrim = String(rawPosition ?? '').trim();

  // 1. Check exact match in new catalog first
  const directCat = getCategoryRecord(catTrim);
  const directPart = subTrim ? getPartRecord(subTrim, directCat?.name_ar || '') : null;

  // 2. Check explicit legacy subcategory rules (these can also extract an inferred position!)
  const normSub = normalizeLookup(subTrim);
  const legacySubRule = normSub ? LEGACY_SUB_LOOKUP.get(normSub) : null;

  let canonicalCategory = directCat?.name_ar || '';
  let canonicalSubcategory = '';
  let inferredPosition = null;

  if (legacySubRule && (!directPart || normalizeLookup(directPart.name_ar) !== normSub)) {
    canonicalCategory = legacySubRule.category;
    canonicalSubcategory = legacySubRule.subcategory;
    inferredPosition = legacySubRule.position || null;
  } else if (directPart) {
    canonicalCategory = directPart.category_ar;
    canonicalSubcategory = directPart.name_ar;
  } else if (legacySubRule) {
    canonicalCategory = legacySubRule.category;
    canonicalSubcategory = legacySubRule.subcategory;
    inferredPosition = legacySubRule.position || null;
  }

  if (!canonicalCategory && catTrim) {
    const mappedLegacyCat = LEGACY_CAT_LOOKUP.get(normalizeLookup(catTrim));
    canonicalCategory = mappedLegacyCat || catTrim;
  }

  const finalSub = canonicalSubcategory || subTrim;
  const positionType = getPartPositionType(finalSub, canonicalCategory);
  const resolvedPosition = positionType === POSITION_TYPES.NONE
    ? null
    : (normalizePositionValue(posTrim, positionType) || inferredPosition || null);

  return {
    category: canonicalCategory,
    subcategory: finalSub,
    position: resolvedPosition,
    positionType
  };
}
