// Canonical 2-level automotive spare parts catalog (Main Category > Sub-part)
// paired with dynamic Position / Side presets and backward-compatible legacy mapping.

export const SHOW_CONSUMABLES = true;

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

function definePart(categoryId, id, nameAr, nameEn, positionType = 'none', options = {}) {
  return Object.freeze({
    id,
    category_id: categoryId,
    name_ar: nameAr,
    name_en: nameEn,
    position_type: positionType,
    is_consumable: Boolean(options.is_consumable),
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
        search_aliases: ['طرمبة باور', 'طرمبة دركسيون', 'طلمبة باور', 'power steering pump']
      }),
      definePart('suspension_steering', 'steering_column', 'عمود دركسيون', 'Steering Column', 'none', {
        search_aliases: ['عمود توجيه', 'steering column', 'steering shaft']
      }),
      definePart('suspension_steering', 'complete_steering_column', 'قطمة دركسيون كاملة', 'Complete Steering Column Assembly', 'none', {
        search_aliases: ['قطمة دركسيون', 'قطمة', 'steering column assembly']
      }),
      definePart('suspension_steering', 'steering_gearbox', 'خزنة دركسيون', 'Steering Gearbox', 'none', {
        search_aliases: ['دودة دركسيون', 'علبة دركسيون', 'steering box', 'steering gearbox']
      }),
      definePart('suspension_steering', 'complete_strut_assembly', 'مساعد كامل (بالسوستة والبطاحة)', 'Complete Strut Assembly', '4_corners', {
        search_aliases: ['مساعد كامل', 'strut assembly', 'مساعد بالسوستة', 'كويل أوفر']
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
        search_aliases: ['سرة عجل', 'رولمان بلي عجل', 'كورة عجل', 'بيلي عجل', 'wheel hub', 'hub bearing']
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
      definePart('brakes', 'brake_rotor', 'طنبورة', 'Brake Rotor', '4_corners', {
        search_aliases: ['طنابير', 'ديسك فرامل', 'دسكات فرامل', 'brake disc', 'brake rotor']
      }),
      definePart('brakes', 'brake_caliper', 'كاليبر فرامل', 'Brake Caliper', '4_corners', {
        search_aliases: ['كاليبر', 'خزنة فرامل', 'brake caliper', 'caliper']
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
      definePart('cooling_system', 'radiator_hoses', 'خراطيم مياه', 'Radiator Hoses', 'none', {
        search_aliases: ['خرطوم مياه', 'خرطوم رادياتير', 'خراطيم تبريد', 'coolant hoses', 'radiator hose']
      }),
      definePart('cooling_system', 'water_pump', 'طلمبة مياه', 'Water Pump', 'none', {
        search_aliases: ['طرمبة مياه', 'مضخة مياه', 'water pump']
      }),
      definePart('cooling_system', 'cooler', 'كولر (مبرد زيت / إنتركولر)', 'Oil Cooler / Intercooler', 'none', {
        search_aliases: ['كولر', 'كولر زيت', 'مبرد زيت', 'إنتركولر', 'انتركولر', 'oil cooler', 'intercooler']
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
      definePart('electrical_controls', 'engine_wiring_harness', 'ضفيرة موتور', 'Engine Wiring Harness', 'none', {
        search_aliases: ['ضفيرة كهرباء', 'ضفيرة محرك', 'engine harness', 'wiring harness']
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
        search_aliases: ['ماكينة رفع الإزاز', 'موتور سلك الإزاز', 'رافعة إزاز', 'ماكينة إزاز', 'window regulator', 'window motor']
      }),
      definePart('electrical_controls', 'power_window_switch', 'زراير زجاج كهربائي', 'Power Window Switch', '4_corners', {
        search_aliases: ['مفتاح زجاج', 'زرار إزاز', 'لوحة زراير زجاج', 'window switch', 'power window switch']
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
      definePart('body_exterior', 'front_half_cut', 'نص أمامي كامل (شامل واجهة، فوانيس، تابلوه، عفشة)', 'Complete Front Half Cut', 'none', {
        search_aliases: ['نص أمامي', 'نص عربية', 'نصف أمامي', 'واجهة كاملة', 'front cut', 'half cut', 'nose cut']
      }),
      definePart('body_exterior', 'front_grille', 'شبكة', 'Front Grille', 'none', {
        search_aliases: ['شبكة أمامية', 'جريل', 'شبكة إكصدام', 'grille', 'front grille']
      }),
      definePart('body_exterior', 'hood', 'كبوت', 'Hood', 'none', {
        search_aliases: ['غطاء محرك', 'غطاء كبوت', 'hood', 'bonnet']
      }),
      definePart('body_exterior', 'radiator_core_support', 'صدر صاج', 'Radiator Core Support', 'none', {
        search_aliases: ['صدر عربية', 'صدر رادياتير', 'واجهة صاج', 'core support', 'radiator support']
      }),
      definePart('body_exterior', 'washer_reservoir', 'قربة مساحات', 'Windshield Washer Reservoir', 'none', {
        search_aliases: ['خزان مساحات', 'قربة مياه مساحات', 'washer tank', 'washer reservoir']
      }),
      definePart('body_exterior', 'door_shell', 'باب', 'Door', '4_corners', {
        search_aliases: ['باب سيارة', 'باب أمامي', 'باب خلفي', 'door', 'car door']
      }),
      definePart('body_exterior', 'door_handle_lock', 'مقبض قفل باب', 'Door Handle & Lock', '4_corners', {
        search_aliases: ['أوكر باب', 'أكرة باب', 'مقبض باب', 'قفل باب', 'كالون باب', 'door handle', 'door lock']
      }),
      definePart('body_exterior', 'door_moldings', 'باكتات أبواب', 'Door Moldings', '4_corners', {
        search_aliases: ['باكتة باب', 'نيكل أبواب', 'جريدة باب', 'door molding', 'door trim']
      }),
      definePart('body_exterior', 'fender', 'رفرف', 'Fender', '4_corners', {
        search_aliases: ['رفارف', 'رفرف صاج', 'fender', 'wing']
      }),
      definePart('body_exterior', 'mud_flaps', 'دلايات رفارف', 'Mud Flaps', '4_corners', {
        search_aliases: ['دلاية رفرف', 'دلايات', 'كارتيرة رفرف', 'mud flaps', 'splash guards']
      }),
      definePart('body_exterior', 'bumper', 'إكصدام', 'Bumper', 'front_rear', {
        search_aliases: ['اكصدام', 'صدام', 'إكصدام أمامي', 'إكصدام خلفي', 'bumper']
      }),
      definePart('body_exterior', 'bumper_valance', 'ستارة', 'Bumper Valance', 'front_rear', {
        search_aliases: ['ستارة إكصدام', 'شفة إكصدام', 'دقن إكصدام', 'valance', 'bumper lip', 'apron']
      }),
      definePart('body_exterior', 'exterior_wiper_arm', 'ذراع مساحات خارجي', 'Wiper Arm', 'left_right', {
        search_aliases: ['ذراع مساحة', 'دراع مساحات', 'مساحات خارجي', 'wiper arm']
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
      definePart('lights_mirrors', 'headlight', 'كشاف أمامي', 'Headlight', 'left_right', {
        search_aliases: ['فانوس أمامي', 'كشاف', 'فانوس', 'headlight', 'headlamp']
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
      definePart('interior_cabin', 'seat_set', 'طقم كراسي', 'Seat Set', 'none', {
        search_aliases: ['كراسي', 'مقاعد', 'صالون كامل', 'seats', 'seat set']
      }),
      definePart('interior_cabin', 'armrest', 'أرم رست', 'Center Armrest', 'none', {
        search_aliases: ['مسند يد', 'ارم رست', 'كونسول وسط', 'armrest', 'center armrest']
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
      definePart('interior_cabin', 'rear_parcel_shelf', 'رف كاست خلفي', 'Rear Parcel Shelf', 'none', {
        search_aliases: ['رف شنطة', 'رف سماعات خلفي', 'طبلية شنطة', 'parcel shelf', 'rear deck']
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
      definePart('fuel_filters', 'fuel_pump', 'طلمبة بنزين', 'Fuel Pump', 'none', {
        search_aliases: ['طرمبة بنزين', 'مضخة بنزين', 'قلب طلمبة بنزين', 'fuel pump']
      }),
      definePart('fuel_filters', 'fuel_level_sender', 'عوامة بنزين', 'Fuel Level Sender', 'none', {
        search_aliases: ['عوامة تانك', 'حساس مستوى بنزين', 'fuel sender', 'fuel float']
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
  { match: ['طرمبة بنزين', 'تانك بنزين'], category: 'دورة وقود وفلاتر', subcategory: 'طلمبة بنزين', position: null },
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
  { match: ['باب (أمامي / خلفي)', 'باب شنطة'], category: 'صاج وأجزاء خارجية', subcategory: 'باب', position: null },
  { match: ['قفل باب', 'مقبض خارجي', 'موتور قفل مركزي'], category: 'صاج وأجزاء خارجية', subcategory: 'مقبض قفل باب', position: null },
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
  { match: ['كونسول'], category: 'صالون وداخلية', subcategory: 'أرم رست', position: null }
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
  const norm = normalizeLookup(raw);
  if (!norm) return null;

  const category = categoryIdOrName ? getCategoryRecord(categoryIdOrName) : null;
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

export function getCategories({ includeConsumables = SHOW_CONSUMABLES } = {}) {
  return CATALOG_CATEGORIES
    .filter((category) => includeConsumables || category.parts.some((part) => !part.is_consumable))
    .map((category) => category.name_ar);
}

export function getCategoryParts(categoryIdOrName, { includeConsumables = SHOW_CONSUMABLES } = {}) {
  const category = getCategoryRecord(categoryIdOrName);
  if (!category) return [];
  return category.parts.filter((part) => includeConsumables || !part.is_consumable);
}

export function getSubcategories(categoryIdOrName, { includeConsumables = SHOW_CONSUMABLES } = {}) {
  return getCategoryParts(categoryIdOrName, { includeConsumables }).map((part) => part.name_ar);
}

export function isValidCategory(category) {
  const raw = String(category ?? '').trim();
  if (!raw) return false;
  return Object.prototype.hasOwnProperty.call(PRODUCT_CATEGORIES, raw);
}

export function isValidSubcategory(category, subcategory, { includeConsumables = SHOW_CONSUMABLES } = {}) {
  const rawCat = String(category ?? '').trim();
  const rawSub = String(subcategory ?? '').trim();
  if (!rawCat || !rawSub) return false;
  const subs = getSubcategories(rawCat, { includeConsumables });
  return subs.includes(rawSub);
}

export function isConsumablePart(partIdOrName, categoryIdOrName = '') {
  const part = getPartRecord(partIdOrName, categoryIdOrName);
  return Boolean(part?.is_consumable);
}

export function getPartPositionType(partIdOrName, categoryIdOrName = '') {
  const part = getPartRecord(partIdOrName, categoryIdOrName);
  return part?.position_type || POSITION_TYPES.NONE;
}

export function getPositionOptions(positionType) {
  if (!positionType || positionType === POSITION_TYPES.NONE) return [];
  const preset = POSITION_PRESETS[positionType];
  return Array.isArray(preset) ? [...preset] : [];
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
