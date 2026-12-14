/**
 * Built-In Static Visual Car Diagrams Configuration
 *
 * Maps local 16:9 technical-manual cutaway illustrations in /public/diagrams/
 * with exact percentage coordinates (0-100 from left/top) for pinpoint dots
 * and margin leader-line callout labels.
 *
 * Single source of truth: NEVER duplicates Arabic/English category or part names.
 * Every pin resolves its labels, position_type, and is_consumable dynamically
 * from /product-categories.js.
 */
import {
  CATALOG_CATEGORIES,
  SHOW_CONSUMABLES,
  getCategoryRecord,
  getPartRecord
} from '../../product-categories.js';

export const FULL_CAR_DIAGRAM_ID = 'full_car';

const RAW_BUILTIN_DIAGRAMS = Object.freeze({
  [FULL_CAR_DIAGRAM_ID]: Object.freeze({
    id: FULL_CAR_DIAGRAM_ID,
    level: 1,
    imageUrl: '/diagrams/full-car.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'fc_lights_mirrors',
        targetType: 'category',
        categoryId: 'lights_mirrors',
        pinX: 9.8,
        pinY: 57.5,
        labelX: 11,
        labelY: 36,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '9.1,54.0 10.6,55.8 10.7,62.2 9.4,61.5 8.7,57.2', subLabel: 'كشاف أمامي', subLabelEn: 'Headlight' }),
          Object.freeze({ points: '22.2,82.5 27.5,83.5 29.3,86.0 28.0,87.5 23.0,86.2 21.8,84.2', subLabel: 'فانوس شبورة', subLabelEn: 'Fog Light' }),
          Object.freeze({ points: '88.5,28.5 90.6,25.2 91.6,27.5 91.5,31.8 90.2,32.5 88.6,30.5', subLabel: 'فانوس خلفي', subLabelEn: 'Taillight' }),
          Object.freeze({ points: '53.0,45.8 54.5,43.8 57.2,44.2 58.5,46.2 58.3,48.5 56.5,49.8 53.6,49.5 52.6,48.0', subLabel: 'مراية باب', subLabelEn: 'Side Mirror' }),
          Object.freeze({ points: '29.6,27.0 30.2,25.0 31.6,25.0 32.1,26.8 31.3,29.5 29.8,29.8', subLabel: 'مراية باب', subLabelEn: 'Side Mirror' })
        ])
      }),
      Object.freeze({
        id: 'fc_engine',
        targetType: 'category',
        categoryId: 'engine_transmission_drivetrain',
        pinX: 27,
        pinY: 51,
        labelX: 21,
        labelY: 18,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '20.2,52.0 21.2,48.8 26.8,44.8 30.2,46.8 33.5,50.5 34.0,54.8 35.4,57.5 34.8,62.2 28.2,67.5 24.5,67.0 21.8,63.2 20.4,58.0', subLabel: 'المحرك (موتور)', subLabelEn: 'Engine' }),
          Object.freeze({ points: '33.8,62.5 36.8,60.0 43.2,58.2 46.5,60.2 46.5,63.5 41.2,67.8 36.5,72.8 33.2,71.0 33.0,66.0', subLabel: 'الفتيس', subLabelEn: 'Transmission' }),
          Object.freeze({ points: '45.8,60.0 54.8,54.2 56.8,53.2 67.8,47.2 68.8,49.5 57.5,56.2 55.2,57.2 46.5,62.5', subLabel: 'عمود كردان', subLabelEn: 'Driveshaft' }),
          Object.freeze({ points: '68.0,45.5 70.2,42.5 73.0,43.5 74.2,47.5 73.2,50.5 70.5,51.2 68.2,50.2', subLabel: 'دفرنسيل وكارونة', subLabelEn: 'Differential & Crown' }),
          Object.freeze({ points: '83.5,43.0 85.4,41.0 87.4,39.6 88.6,40.4 90.4,39.7 91.0,40.8 90.8,42.2 89.2,43.2 89.2,44.8 87.8,46.2 85.6,47.4 85.2,45.0', subLabel: 'شكمان وعادم', subLabelEn: 'Exhaust & Muffler' })
        ])
      }),
      Object.freeze({
        id: 'fc_electrical',
        targetType: 'category',
        categoryId: 'electrical_controls',
        pinX: 38.5,
        pinY: 51,
        labelX: 38,
        labelY: 10,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '35.3,51.2 38.6,48.8 42.3,51.5 42.2,57.0 38.0,59.5 35.4,56.8', subLabel: 'بطارية', subLabelEn: 'Battery' }),
          Object.freeze({ points: '28.2,69.5 29.5,66.5 31.8,65.5 33.3,67.8 33.0,71.5 31.0,73.5 28.8,72.8', subLabel: 'دينامو ومارش', subLabelEn: 'Alternator & Starter' })
        ])
      }),
      Object.freeze({
        id: 'fc_interior',
        targetType: 'category',
        categoryId: 'interior_cabin',
        pinX: 55,
        pinY: 32,
        labelX: 60,
        labelY: 7,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '29.2,34.0 34.5,25.0 40.5,17.5 47.5,11.8 54.5,8.8 60.5,8.2 66.5,10.2 72.5,14.5 78.0,19.5 80.3,25.5 78.5,30.8 73.5,33.8 68.0,39.5 65.2,48.0 64.2,57.5 63.2,61.8 59.5,65.5 55.0,66.2 52.5,61.0 49.8,57.5 49.8,51.5 49.0,47.5 46.5,49.5 41.0,47.2 34.5,42.5 29.5,37.5', subLabel: 'تابلوه وكراسي', subLabelEn: 'Dashboard & Seats' })
        ])
      }),
      Object.freeze({
        id: 'fc_fuel',
        targetType: 'category',
        categoryId: 'fuel_filters',
        pinX: 79,
        pinY: 37,
        labelX: 84,
        labelY: 13,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '70.8,35.5 72.5,31.2 74.5,30.2 76.2,32.5 80.5,33.2 84.5,35.2 85.8,37.8 85.2,41.2 81.2,43.2 76.5,42.8 71.5,39.8', subLabel: 'خزان وطلمبة وقود', subLabelEn: 'Fuel Tank & Pump' }),
          Object.freeze({ points: '84.0,34.5 85.8,32.0 89.2,33.2 89.8,36.8 85.5,39.2 84.8,37.5 88.2,35.5 87.8,34.2 85.5,33.8', subLabel: 'ماسورة وغطاء الوقود', subLabelEn: 'Fuel Filler Neck' })
        ])
      }),
      Object.freeze({
        id: 'fc_suspension',
        targetType: 'category',
        categoryId: 'suspension_steering',
        pinX: 39.2,
        pinY: 68.5,
        labelX: 51,
        labelY: 91,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '21.2,42.2 23.2,41.8 24.1,44.2 23.4,50.8 21.0,51.0 20.6,45.5', subLabel: 'مساعد أمامي شمال', subLabelEn: 'Front Left Strut' }),
          Object.freeze({ points: '37.8,57.5 40.4,57.2 41.0,66.0 40.3,75.0 38.6,75.2 38.4,66.5 37.5,64.0', subLabel: 'مساعد أمامي يمين', subLabelEn: 'Front Right Strut' }),
          Object.freeze({ points: '28.7,79.4 28.8,78.0 30.6,76.6 31.2,74.2 32.8,74.8 33.4,76.8 33.0,78.4 35.6,78.8 37.5,80.2 37.6,81.8 35.2,80.8 33.0,81.2 31.1,82.4 29.6,81.4', subLabel: 'مقص أمامي', subLabelEn: 'Front Control Arm' }),
          Object.freeze({ points: '32.4,73.5 33.6,72.0 34.8,72.6 35.8,74.2 37.3,75.8 36.8,77.2 35.0,76.2 33.5,75.2 32.2,74.5', subLabel: 'اسكترا وتيش دركسيون', subLabelEn: 'Steering Rack & Tie Rod' }),
          Object.freeze({ points: '75.8,38.0 77.2,37.5 78.3,43.5 78.5,51.5 76.5,52.0 75.7,45.5', subLabel: 'مساعد خلفي', subLabelEn: 'Rear Strut' }),
          Object.freeze({ points: '70.2,55.2 72.5,53.5 76.5,52.2 77.5,54.2 72.8,57.2 70.5,56.8', subLabel: 'مقص خلفي', subLabelEn: 'Rear Control Arm' })
        ])
      }),
      Object.freeze({
        id: 'fc_body',
        targetType: 'category',
        categoryId: 'body_exterior',
        pinX: 65,
        pinY: 61,
        labelX: 76,
        labelY: 84,
        hitLayer: 1,
        hitZones: Object.freeze([
          Object.freeze({ points: '10.6,51.8 13.4,47.0 18.8,41.5 26.8,35.8 29.8,37.8 36.2,43.5 44.5,48.8 46.8,49.8 43.2,54.8 39.2,57.5 34.5,54.0 34.2,49.5 26.8,44.5 20.5,48.5 14.2,54.2 11.2,56.2', subLabel: 'كبوت ورفرف', subLabelEn: 'Hood & Front Fender' }),
          Object.freeze({ points: '8.2,56.5 9.5,63.2 11.2,69.5 15.8,76.5 23.2,81.8 29.5,83.8 34.6,83.2 34.8,89.2 30.8,90.8 24.5,90.0 17.5,86.5 11.8,81.5 8.5,76.5 8.0,70.5 7.8,62.5', subLabel: 'إكصدام أمامي وشبكة', subLabelEn: 'Front Bumper & Grille' }),
          Object.freeze({ points: '48.8,49.8 49.5,60.0 49.2,70.5 48.5,79.8 61.5,71.2 75.5,62.2 76.2,52.5 76.0,42.5 75.2,35.5 64.5,40.2 51.5,47.5', subLabel: 'أبواب جانبية', subLabelEn: 'Side Doors' }),
          Object.freeze({ points: '47.5,79.5 61.5,71.2 75.5,62.0 76.5,65.2 62.5,74.2 48.2,83.2', subLabel: 'عتب جانبي', subLabelEn: 'Side Skirt / Rocker Panel' }),
          Object.freeze({ points: '72.0,12.2 78.2,13.5 84.5,16.5 89.5,20.8 91.2,25.5 91.8,31.8 92.0,39.5 90.8,45.8 87.2,50.5 85.8,44.2 82.5,41.8 78.5,42.8 75.5,35.5 79.8,29.5 80.5,24.8 77.2,18.2', subLabel: 'رفرف خلفي وشنطة', subLabelEn: 'Rear Quarter & Trunk' })
        ])
      }),
      Object.freeze({
        id: 'fc_brakes',
        targetType: 'category',
        categoryId: 'brakes',
        pinX: 81.8,
        pinY: 54.0,
        labelX: 87,
        labelY: 50,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '38.0,74.0 40.8,71.2 43.8,71.8 45.8,74.8 46.5,79.5 45.5,85.0 43.2,88.8 40.2,90.2 37.8,88.5 36.8,84.0 36.5,79.2 37.0,76.0', subLabel: 'فرامل أمامية', subLabelEn: 'Front Brakes' }),
          Object.freeze({ points: '79.5,48.5 81.8,46.2 84.0,46.8 85.2,49.8 85.2,54.2 84.2,58.5 82.2,61.2 79.8,61.8 78.0,59.5 77.6,55.2 78.2,51.2', subLabel: 'فرامل خلفية', subLabelEn: 'Rear Brakes' })
        ])
      }),
      Object.freeze({
        id: 'fc_ac',
        targetType: 'category',
        categoryId: 'air_conditioning',
        pinX: 26,
        pinY: 75,
        labelX: 25,
        labelY: 92,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '23.8,68.8 28.4,70.2 28.5,83.2 23.9,81.2', subLabel: 'سربنتينة ومكونات التكييف', subLabelEn: 'A/C Condenser & Lines' })
        ])
      }),
      Object.freeze({
        id: 'fc_cooling',
        targetType: 'category',
        categoryId: 'cooling_system',
        pinX: 17,
        pinY: 67,
        labelX: 10,
        labelY: 82,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '11.8,56.8 13.0,56.0 22.8,64.2 22.6,81.0 21.4,81.0 12.2,72.2', subLabel: 'رادياتير ومروحة', subLabelEn: 'Radiator & Fan' })
        ])
      })
    ])
  }),

  engine_transmission_drivetrain: Object.freeze({
    id: 'engine_transmission_drivetrain',
    level: 2,
    categoryId: 'engine_transmission_drivetrain',
    imageUrl: '/diagrams/engine.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'eng_throttle_body',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'throttle_body',
        pinX: 7,
        pinY: 26,
        labelX: 9,
        labelY: 11,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '4,22 9.8,22 9.8,31.2 4,31.2' })
        ])
      }),
      Object.freeze({
        id: 'eng_manifold',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'manifold',
        pinX: 18,
        pinY: 25,
        labelX: 23,
        labelY: 9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '10,20 20.5,17 24.5,24 23.8,33 13.5,36.5 10,28' })
        ])
      }),
      Object.freeze({
        id: 'eng_cylinder_head',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'cylinder_head',
        pinX: 34,
        pinY: 19,
        labelX: 43,
        labelY: 7,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '24.5,16 38.5,9.5 43.8,14 43.5,19.5 29.8,26 24.5,22.5' }),
          Object.freeze({ points: '24.5,31 39.2,23.8 44,28.5 42.5,38 30.2,44.8 25,40.5' })
        ])
      }),
      Object.freeze({
        id: 'eng_camshaft',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'camshaft',
        pinX: 35.5,
        pinY: 33.5,
        labelX: 31,
        labelY: 7,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '26.5,33 38.5,26.5 41.5,31.5 30,39.5' })
        ])
      }),
      Object.freeze({
        id: 'eng_turbocharger',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'turbocharger',
        pinX: 49,
        pinY: 19,
        labelX: 57,
        labelY: 9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '44.5,12 52.5,12.5 56,16 55.5,23 51.5,29 44.5,23' })
        ])
      }),
      Object.freeze({
        id: 'eng_short_block',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'short_block',
        pinX: 33,
        pinY: 57,
        labelX: 15,
        labelY: 43,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '23,55 28,48 39,41 44.5,46 45.2,67 30,75.5 23.2,69' })
        ])
      }),
      Object.freeze({
        id: 'eng_timing_belt',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'timing_belt',
        pinX: 17,
        pinY: 62,
        labelX: 8,
        labelY: 63,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '14.2,51 18.6,51 21,75 18,78.5 15.5,77.5 16.5,67 14.2,57' })
        ])
      }),
      Object.freeze({
        id: 'eng_oil_pump',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'oil_pump',
        pinX: 22,
        pinY: 72,
        labelX: 11,
        labelY: 84,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '19.8,68.8 21.8,66.5 23.8,67.5 24.6,71.2 24.0,75.2 21.8,76.8 19.6,74.8 19.2,71.5' })
        ])
      }),
      Object.freeze({
        id: 'eng_oil_pan',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'oil_pan',
        pinX: 34,
        pinY: 80,
        labelX: 27,
        labelY: 93,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '24.5,77.5 38.2,70 43.8,74 43.2,79 36.8,88 31,91.5 25.2,86' })
        ])
      }),
      Object.freeze({
        id: 'eng_engine_mounts',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'engine_mounts',
        pinX: 47,
        pinY: 75,
        labelX: 48,
        labelY: 93,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '44.5,74.5 46.8,69.8 49.5,70.2 51.0,75.5 49.2,80.5 45.5,79.8' }),
          Object.freeze({ points: '39.8,86.5 42.2,80.5 44.8,80.8 46.4,86.8 44.2,91.2 40.5,90.5' })
        ])
      }),
      Object.freeze({
        id: 'eng_clutch_kit',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'clutch_kit',
        pinX: 48.5,
        pinY: 54.5,
        labelX: 56,
        labelY: 82,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '45.2,52.5 46.5,47.8 49.0,45.8 51.5,47.5 52.0,55.0 51.0,61.5 48.5,63.8 46.2,61.8 45.2,57.5' })
        ])
      }),
      Object.freeze({
        id: 'eng_flywheel',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'flywheel',
        pinX: 53.2,
        pinY: 55.5,
        labelX: 69,
        labelY: 79,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '51.0,46.8 53.2,47.2 54.8,51.8 54.8,58.2 53.0,62.4 50.8,62.8 51.8,55.0' })
        ])
      }),
      Object.freeze({
        id: 'eng_transmission',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'automatic_transmission',
        variantPartIds: Object.freeze(['automatic_transmission', 'manual_transmission']),
        labelOverrideAr: 'فتيس',
        labelOverrideEn: 'Transmission',
        pinX: 61.5,
        pinY: 48,
        labelX: 71,
        labelY: 66,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '53.8,44 57.5,31.5 66.8,30.5 70.5,40 69.5,49.5 68.2,56.5 61.5,60.5 54.8,57.5' })
        ])
      }),
      Object.freeze({
        id: 'eng_driveshaft',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'driveshaft',
        pinX: 75,
        pinY: 36,
        labelX: 82,
        labelY: 54,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '68.5,38.5 81,29.5 82.5,35.5 70,44' })
        ])
      }),
      Object.freeze({
        id: 'eng_complete_differential',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'complete_differential',
        pinX: 84.5,
        pinY: 25,
        labelX: 87,
        labelY: 12,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '79,22 86.5,21.5 91.5,29.5 89.5,35.5 79.5,35.5' }),
          Object.freeze({ points: '73.5,20.5 82,24 97.2,35.5 96.5,38.5 73.5,22.5' })
        ])
      }),
      Object.freeze({
        id: 'eng_differential_crown_pinion',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'differential_crown_pinion',
        pinX: 85.8,
        pinY: 29.5,
        labelX: 91,
        labelY: 41,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '82.2,24.5 88.5,24.5 88.8,32.5 82.2,32.5' })
        ])
      })
    ])
  }),

  suspension_steering: Object.freeze({
    id: 'suspension_steering',
    level: 2,
    categoryId: 'suspension_steering',
    imageUrl: '/diagrams/suspension.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'susp_strut_mount',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'strut_mount',
        pinX: 38.5,
        pinY: 7.5,
        labelX: 22,
        labelY: 8,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '34.5,4 42,4 42,11 34.5,11' })
        ])
      }),
      Object.freeze({
        id: 'susp_coil_spring',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'coil_spring',
        pinX: 38,
        pinY: 21.5,
        labelX: 21,
        labelY: 21,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '35,11 41.2,11 41.2,32.5 35,32.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_shock_absorber',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'shock_absorber',
        pinX: 38,
        pinY: 39.5,
        labelX: 21,
        labelY: 33,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '35.8,32.5 39.8,32.5 39.8,47.8 35.8,47.8' })
        ])
      }),
      Object.freeze({
        id: 'susp_tie_rod_ends',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'tie_rod_ends',
        pinX: 23.8,
        pinY: 42.5,
        labelX: 10,
        labelY: 39,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '21.5,36.5 25.5,36.5 32,47.5 31,50.5 22,45' }),
          Object.freeze({ points: '54.5,64.5 65.5,68.5 65.5,76.8 61.5,76.8 53.5,67.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_sway_bar_link',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'sway_bar_link',
        pinX: 23.2,
        pinY: 54.5,
        labelX: 10,
        labelY: 56,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '21,48.5 25.2,48.5 25.2,60 21,60' }),
          Object.freeze({ points: '49.8,69 53.8,69 53.8,80.2 49.8,80.2' })
        ])
      }),
      Object.freeze({
        id: 'susp_subframe',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'subframe',
        pinX: 27.5,
        pinY: 86.5,
        labelX: 12,
        labelY: 90,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '12.3,71.5 25.5,63 30,63.5 34,71 42,78 49.2,80 49.2,86 41.5,87 37,95 33,95 25,87 12.3,77.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_sway_bar',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'sway_bar',
        pinX: 41.5,
        pinY: 67.5,
        labelX: 47,
        labelY: 91,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '28.2,51.5 31.5,53 31.8,60 39.5,60 46.2,72.5 50.5,68 51.2,71 45.8,77.2 43.2,75.5 39.2,64.5 31,63.2 28.2,59.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_steering_rack',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'steering_rack',
        pinX: 43.2,
        pinY: 57,
        labelX: 59,
        labelY: 88,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '31,47 38.5,50 48,54 50.5,58 55.5,63 53.8,68.5 46.5,65 44.5,61 36.2,57.5 30.8,51.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_steering_column',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'steering_column',
        pinX: 57.5,
        pinY: 37.5,
        labelX: 55,
        labelY: 13,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '46.5,54.5 66,19 67.8,20.8 49.5,57.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_steering_shaft_u_joint',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'steering_shaft_u_joint',
        pinX: 50.5,
        pinY: 51.5,
        labelX: 46,
        labelY: 22,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '47.5,51.5 51.5,47.5 53.5,50.0 49.5,55.5' }),
          Object.freeze({ points: '61.5,24.5 64.5,21.5 66.2,24.0 63.2,27.8' })
        ])
      }),
      Object.freeze({
        id: 'susp_power_steering_pump',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'power_steering_pump',
        pinX: 63.5,
        pinY: 44.2,
        labelX: 75,
        labelY: 20,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '59.6,38.5 65.5,37 68,41.5 67.5,48.5 63.5,51.5 59.6,49.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_wheel_hub',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'wheel_hub',
        pinX: 81.5,
        pinY: 48.5,
        labelX: 89,
        labelY: 25,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '75.5,35 84,37.5 87.8,43 87.5,53 82.5,60.5 76.8,59 73.8,54 74.2,49 76.5,46' })
        ])
      }),
      Object.freeze({
        id: 'susp_cv_axle',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'cv_axle',
        pinX: 64.8,
        pinY: 59.8,
        labelX: 74,
        labelY: 88,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '53,51 58,50 62.5,56.5 74.5,63.5 73.5,68 60,59.5 53,55' })
        ])
      }),
      Object.freeze({
        id: 'susp_control_arm',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'control_arm',
        pinX: 74.5,
        pinY: 64.5,
        labelX: 88,
        labelY: 74,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '60,62 67,62 70,54 73.5,53.5 79.5,67 79.5,74.5 75.5,74.5 59.5,67.5' })
        ])
      })
    ])
  }),

  brakes: Object.freeze({
    id: 'brakes',
    level: 2,
    categoryId: 'brakes',
    imageUrl: '/diagrams/brakes.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'brk_brake_booster',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_booster',
        pinX: 17,
        pinY: 50,
        labelX: 16,
        labelY: 16,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '2.5,46 6.2,36 11.5,30 17.5,28.5 22.8,30.5 26.8,38.5 30.8,56 26.5,67 21.5,72 15.5,73 10.2,69.5 6.8,60.5' })
        ])
      }),
      Object.freeze({
        id: 'brk_master_cylinder',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_master_cylinder',
        pinX: 38,
        pinY: 44,
        labelX: 38,
        labelY: 13,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '31,26 40,23.5 44.5,28 44,44 48.5,46 47.5,58 40,61.5 28.5,51' })
        ])
      }),
      Object.freeze({
        id: 'brk_rotor',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_rotor',
        pinX: 59,
        pinY: 48,
        labelX: 59,
        labelY: 11,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '54.5,23 59,21.2 63.5,22.8 67.2,29 69.2,40 69.4,53 67.4,66 63.5,75.5 58.8,79 53.8,77.5 50.2,69.5 48.6,57 48.8,43 50.8,31' })
        ])
      }),
      Object.freeze({
        id: 'brk_pads',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_pads',
        pinX: 74,
        pinY: 51,
        labelX: 74,
        labelY: 85,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '72,33.5 76.5,34 78,51 76,68 72,69.5 70.5,62 71,44' })
        ])
      }),
      Object.freeze({
        id: 'brk_caliper',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_caliper',
        pinX: 86,
        pinY: 54,
        labelX: 86,
        labelY: 16,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '83,32.5 91.5,33.5 94,47 93.5,67 87,77 79,78 76.5,73 79.5,55 80,41' })
        ])
      })
    ])
  }),

  cooling_system: Object.freeze({
    id: 'cooling_system',
    level: 2,
    categoryId: 'cooling_system',
    imageUrl: '/diagrams/cooling.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'cool_radiator',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'radiator',
        pinX: 21,
        pinY: 36,
        labelX: 16,
        labelY: 9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '5,24 35,4 39,14 38,44 33,53 7,68 5.5,58' })
        ])
      }),
      Object.freeze({
        id: 'cool_radiator_fan',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'radiator_fan',
        pinX: 51,
        pinY: 38,
        labelX: 50,
        labelY: 8,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '40,22 59.5,11 61.5,24 60,51 41,64.5 39,55 39.5,32' })
        ])
      }),
      Object.freeze({
        id: 'cool_expansion_tank',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'coolant_expansion_tank',
        pinX: 75,
        pinY: 25,
        labelX: 86,
        labelY: 10,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '66,11 77,9 86.5,20 84,36 76,48.5 68,40 64.5,24' })
        ])
      }),
      Object.freeze({
        id: 'cool_cooler',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'cooler',
        pinX: 24.5,
        pinY: 77,
        labelX: 15,
        labelY: 92,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '16.5,70 30,61 34,79 20,94 15,86' })
        ])
      }),
      Object.freeze({
        id: 'cool_hoses',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'radiator_hoses',
        pinX: 54,
        pinY: 76,
        labelX: 54,
        labelY: 94,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '37.5,76 47,66 59,70 66,58.5 68.5,65 60,78 48,74 39.5,83' }),
          Object.freeze({ points: '40.5,86 50,78 61,84 68,75.5 70.5,81 62,92.5 51,86 43,93' })
        ])
      }),
      Object.freeze({
        id: 'cool_water_pump',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'water_pump',
        pinX: 84,
        pinY: 64,
        labelX: 87,
        labelY: 92,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '72,66 78,56 80,47 86,44 95,52 94.5,64 93,84 85,84 78,86 73,77' })
        ])
      })
    ])
  }),

  air_conditioning: Object.freeze({
    id: 'air_conditioning',
    level: 2,
    categoryId: 'air_conditioning',
    imageUrl: '/diagrams/ac.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'ac_compressor',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_compressor',
        pinX: 16,
        pinY: 26,
        labelX: 28,
        labelY: 8,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '5,24 19,7 28,16 25,35 12,44 6,36' })
        ])
      }),
      Object.freeze({
        id: 'ac_compressor_bracket',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_compressor_bracket',
        pinX: 15,
        pinY: 72,
        labelX: 14,
        labelY: 93,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '6.5,58 13,52 21.5,59 22,74 25.5,81 17,90 6,80 9,70' })
        ])
      }),
      Object.freeze({
        id: 'ac_condenser',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_condenser',
        pinX: 37,
        pinY: 62,
        labelX: 38,
        labelY: 93,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '26,35 49,57 49.5,88.5 44.5,87 26,68' })
        ])
      }),
      Object.freeze({
        id: 'ac_condenser_fan',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'condenser_fan',
        pinX: 50.5,
        pinY: 42,
        labelX: 48,
        labelY: 11,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '42,18 59,31 59.5,64 56,66 42,48' })
        ])
      }),
      Object.freeze({
        id: 'ac_receiver_drier',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'receiver_drier',
        pinX: 65.5,
        pinY: 28,
        labelX: 67,
        labelY: 8,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '60,10 64,13 69,13 72,17 69,22 69.5,41 65,44 62,41 62,18' })
        ])
      }),
      Object.freeze({
        id: 'ac_blower_motor',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_blower_motor',
        pinX: 84,
        pinY: 35,
        labelX: 86,
        labelY: 11,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '75.5,31 82,19 89,18 94.5,30 92,46 82,52.5 76,45' })
        ])
      }),
      Object.freeze({
        id: 'ac_evaporator',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_evaporator',
        pinX: 68.5,
        pinY: 73,
        labelX: 85,
        labelY: 88,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '61.5,52 65.5,50.5 76,63 76.5,89 72,92.5 61,80' })
        ])
      }),
      Object.freeze({
        id: 'ac_lines',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_lines',
        pinX: 75.5,
        pinY: 57,
        labelX: 88,
        labelY: 64,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '68.5,47 71.5,47 79.2,56.5 79.5,73 75.5,73.5 74.0,67.5 76.5,64.5 76.2,58.5 71.5,53.5 68.2,50' }),
          Object.freeze({ points: '59.5,9 63.5,8.5 65.5,14 67,12.5 72,15.5 71.5,19.5 66.5,18 63,16.5 59.5,12' })
        ])
      })
    ])
  }),

  electrical_controls: Object.freeze({
    id: 'electrical_controls',
    level: 2,
    categoryId: 'electrical_controls',
    imageUrl: '/diagrams/electrical.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'elec_car_battery',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'car_battery',
        pinX: 13.5,
        pinY: 20,
        labelX: 12,
        labelY: 6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '5,14 16,5 22.5,12 22,28 11.5,35.5 5.5,29' })
        ])
      }),
      Object.freeze({
        id: 'elec_battery_tray',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'battery_tray',
        pinX: 14,
        pinY: 40,
        labelX: 11,
        labelY: 47,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '5,38 17.5,30 23.5,36 12,47.5 5,41' })
        ])
      }),
      Object.freeze({
        id: 'elec_battery_cable',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'battery_cable',
        pinX: 30,
        pinY: 28,
        labelX: 30,
        labelY: 8,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '24,22 29,16 35.5,24 35,38 30,41.5 24.5,34' })
        ])
      }),
      Object.freeze({
        id: 'elec_alternator',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'alternator',
        pinX: 45,
        pinY: 20,
        labelX: 46,
        labelY: 6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '37.5,21 43,5.5 51.5,13 51.5,26 44,35 38,27' })
        ])
      }),
      Object.freeze({
        id: 'elec_starter_motor',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'starter_motor',
        pinX: 56,
        pinY: 37,
        labelX: 57,
        labelY: 13,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '48,41 52,29 58.5,23.5 63.5,33 62,43 54.5,50 48,45' })
        ])
      }),
      Object.freeze({
        id: 'elec_ecu',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'engine_control_unit',
        pinX: 71,
        pinY: 15,
        labelX: 72,
        labelY: 6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '62,14 71,5 80.5,14 79,22 70,26.5 62.5,20' })
        ])
      }),
      Object.freeze({
        id: 'elec_tcu',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'transmission_control_unit',
        pinX: 88.5,
        pinY: 18,
        labelX: 90,
        labelY: 7,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '81.5,16 88,9.5 96,17 95,22 89,26 82,21' })
        ])
      }),
      Object.freeze({
        id: 'elec_engine_harness',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'engine_wiring_harness',
        pinX: 82,
        pinY: 42,
        labelX: 90,
        labelY: 29,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '65.5,41 73,31 80,26.5 90,32 96.5,42 91,55 83,58 72,51 66,45' })
        ])
      }),
      Object.freeze({
        id: 'elec_ignition_coil_pack',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'ignition_coil_pack',
        pinX: 13,
        pinY: 58,
        labelX: 10,
        labelY: 66,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '5.5,59 14,50.5 20,56 19,61 12,66 6,63' })
        ])
      }),
      Object.freeze({
        id: 'elec_ignition_coil',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'ignition_coil',
        pinX: 24,
        pinY: 57,
        labelX: 25,
        labelY: 44,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '21,50 26.5,46 27.5,52 25.5,69.5 23,69.5 22.5,54' })
        ])
      }),
      Object.freeze({
        id: 'elec_spark_plug_wires',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'spark_plug_wires',
        pinX: 39,
        pinY: 52,
        labelX: 40,
        labelY: 44,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '27.5,58 36,49 48,50 51.5,55 49,60 44,54 33,57 32,64 28,62' })
        ])
      }),
      Object.freeze({
        id: 'elec_spark_plugs',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'spark_plugs',
        pinX: 41,
        pinY: 64,
        labelX: 42,
        labelY: 71,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '36,58 46.5,58 46.5,69 36,69' })
        ])
      }),
      Object.freeze({
        id: 'elec_turn_signal_stalk',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'turn_signal_stalk_switch',
        pinX: 11,
        pinY: 74,
        labelX: 21,
        labelY: 73,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '4.5,70 18.5,72 17,82 12,77 4.5,73' })
        ])
      }),
      Object.freeze({
        id: 'elec_wiper_stalk',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'wiper_stalk_switch',
        pinX: 11,
        pinY: 86,
        labelX: 11,
        labelY: 96,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '4.5,81 18.5,84 23,81 23,90 16,94.5 11,88 4.5,84' })
        ])
      }),
      Object.freeze({
        id: 'elec_ignition_switch',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'ignition_switch',
        pinX: 28,
        pinY: 80,
        labelX: 27,
        labelY: 96,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '23.5,74 31.5,79 32,93 29.5,93 29.5,84 24,80' })
        ])
      }),
      Object.freeze({
        id: 'elec_wiper_motor',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'wiper_motor',
        pinX: 41,
        pinY: 80,
        labelX: 40,
        labelY: 96,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '33.5,78 43,73.5 51,78.5 50.5,81 36.5,93 35.5,91 39,85 33.5,83' })
        ])
      }),
      Object.freeze({
        id: 'elec_washer_pump',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'washer_pump',
        pinX: 47.2,
        pinY: 89.5,
        labelX: 54,
        labelY: 96,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '44.5,89 48,86 50,89 46.5,93.5 44.5,91' })
        ])
      }),
      Object.freeze({
        id: 'elec_window_regulator',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'window_regulator',
        pinX: 61,
        pinY: 71,
        labelX: 57,
        labelY: 56,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '52,69 68.5,54 69,57 62,79 70.5,75.5 70.5,78 62.5,85 63,93 54,91 54,82 59,75 52,72' })
        ])
      }),
      Object.freeze({
        id: 'elec_window_switch',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'power_window_switch',
        pinX: 79,
        pinY: 71,
        labelX: 74,
        labelY: 60,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '75.5,71 80,64.5 83,68 82.5,74 78.5,78.5 75.5,76' })
        ])
      }),
      Object.freeze({
        id: 'elec_cabin_harness',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'cabin_wiring_harness',
        pinX: 86,
        pinY: 80,
        labelX: 84,
        labelY: 96,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '71.5,79 75,85 84,78 85,64 93,65 96.5,74 88,92 75,93.5 73,88' })
        ])
      })
    ])
  }),

  body_exterior: Object.freeze({
    id: 'body_exterior',
    level: 2,
    categoryId: 'body_exterior',
    imageUrl: '/diagrams/body.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'body_bumper',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'bumper',
        pinX: 20,
        pinY: 26,
        labelX: 16,
        labelY: 8,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '6,19 18,18 28,15 31,8 34.5,14 33,28 21,35.5 8.5,35' })
        ])
      }),
      Object.freeze({
        id: 'body_bumper_valance',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'bumper_valance',
        pinX: 16,
        pinY: 43,
        labelX: 11,
        labelY: 50,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '8.5,38.5 16,42 25,38 33,29.5 35,34 25,44 13,46 8.5,42' })
        ])
      }),
      Object.freeze({
        id: 'body_front_grille',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'front_grille',
        pinX: 31.5,
        pinY: 40,
        labelX: 36,
        labelY: 54,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '24.5,37 38.5,31 39.5,42.5 25.5,49.5' })
        ])
      }),
      Object.freeze({
        id: 'body_front_half_cut',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'front_half_cut',
        pinX: 29,
        pinY: 74,
        labelX: 24,
        labelY: 94,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '13,68 28,51 39,60 46.5,58 45.5,84 35,88 31,92.5 17,89 13.5,79' })
        ])
      }),
      Object.freeze({
        id: 'body_hood',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'hood',
        pinX: 56,
        pinY: 18,
        labelX: 56,
        labelY: 6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '42.5,17 53,6 65,13 71,15 68,21 53,29 42.5,22' })
        ])
      }),
      Object.freeze({
        id: 'body_core_support',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'radiator_core_support',
        pinX: 50,
        pinY: 34,
        labelX: 50,
        labelY: 55,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '43.5,26.5 59.5,34 57.5,51.5 43,43.5' })
        ])
      }),
      Object.freeze({
        id: 'body_wiper_arm',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'exterior_wiper_arm',
        pinX: 71.5,
        pinY: 41,
        labelX: 76,
        labelY: 33,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '63.5,46.5 78.5,33.5 79.5,36 65,48.5' })
        ])
      }),
      Object.freeze({
        id: 'body_fender',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'fender',
        pinX: 87,
        pinY: 19,
        labelX: 84,
        labelY: 7,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '78,21 88,12 92,6.5 94,18 93.5,33.5 90.5,34 90,23 82,25 79,30' })
        ])
      }),
      Object.freeze({
        id: 'body_mud_flaps',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'mud_flaps',
        pinX: 91.5,
        pinY: 39.5,
        labelX: 90,
        labelY: 48,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '90,34.5 93.5,34.5 93.5,44 90,44' })
        ])
      }),
      Object.freeze({
        id: 'body_door_handle',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'door_handle_lock',
        pinX: 62,
        pinY: 60,
        labelX: 55,
        labelY: 70,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '57.5,56 66,57 65.5,64 58.5,64.5' })
        ])
      }),
      Object.freeze({
        id: 'body_door_shell',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'door_shell',
        pinX: 77,
        pinY: 67,
        labelX: 90,
        labelY: 80,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '65,67 70,51 79,44 80,57 90.5,51 91.5,61 86,76 65.5,88.5 63,79' })
        ])
      }),
      Object.freeze({
        id: 'body_door_hinge',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'door_hinge',
        pinX: 64,
        pinY: 79,
        labelX: 54,
        labelY: 84,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '62.2,76.5 65.8,76.2 66.0,82.2 62.2,82.2' })
        ])
      }),
      Object.freeze({
        id: 'body_door_moldings',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'door_moldings',
        pinX: 77.5,
        pinY: 84.5,
        labelX: 75,
        labelY: 94,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '65.5,91 88.5,75.5 89,79 66.5,93.5' })
        ])
      })
    ])
  }),

  lights_mirrors: Object.freeze({
    id: 'lights_mirrors',
    level: 2,
    categoryId: 'lights_mirrors',
    imageUrl: '/diagrams/lights.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'lm_headlight',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'headlight',
        pinX: 21,
        pinY: 32,
        labelX: 21,
        labelY: 9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '5.5,18 9,12.5 22,19 32,27 37.5,40 31,47 16,51.5 8,38' })
        ])
      }),
      Object.freeze({
        id: 'lm_dome_light',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'interior_dome_light',
        pinX: 53.5,
        pinY: 26,
        labelX: 53,
        labelY: 8,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '42,27 55,11.5 64.5,18 64,28 51,41 43,34' })
        ])
      }),
      Object.freeze({
        id: 'lm_side_mirror',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'side_mirror',
        pinX: 84,
        pinY: 27,
        labelX: 84,
        labelY: 9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '70.5,10.5 78,20 82,16 93,23 94,36 89,40.5 79,36 72,33' })
        ])
      }),
      Object.freeze({
        id: 'lm_turn_signal',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'turn_signal_light',
        pinX: 15,
        pinY: 75,
        labelX: 15,
        labelY: 91,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '8,68 15,65.5 22,70 21,82 14,83.5 9,78' })
        ])
      }),
      Object.freeze({
        id: 'lm_side_marker',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'fender_side_marker',
        pinX: 34.5,
        pinY: 76,
        labelX: 35,
        labelY: 91,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '28.5,75 34,68.5 39.5,69 39.5,76 33,82.5 29,81' })
        ])
      }),
      Object.freeze({
        id: 'lm_rearview_mirror',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'rearview_mirror',
        pinX: 56,
        pinY: 69,
        labelX: 57,
        labelY: 91,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '48,54 54,50.5 54,60 64,55.5 66.5,66 50,84 46,79 47,69 52,63' })
        ])
      }),
      Object.freeze({
        id: 'lm_taillight',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'taillight',
        pinX: 82,
        pinY: 73,
        labelX: 83,
        labelY: 93,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '68.5,82 75,62 94,57.5 95.5,64 87,83 75,86.5' })
        ])
      })
    ])
  }),

  interior_cabin: Object.freeze({
    id: 'interior_cabin',
    level: 2,
    categoryId: 'interior_cabin',
    imageUrl: '/diagrams/interior.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'int_cluster',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'instrument_cluster',
        pinX: 24,
        pinY: 10,
        labelX: 12,
        labelY: 9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '19,8 24,5.5 28.5,10 27.5,15 20,13' })
        ])
      }),
      Object.freeze({
        id: 'int_steering_wheel',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'steering_wheel',
        pinX: 11.8,
        pinY: 22.5,
        labelX: 10,
        labelY: 16,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '6.5,24 11,20 15,28 14,39 9.5,42.5 5.5,35' })
        ])
      }),
      Object.freeze({
        id: 'int_steering_wheel_airbag',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'steering_wheel_airbag',
        pinX: 10.0,
        pinY: 31.2,
        labelX: 8,
        labelY: 44,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '7.8,28.5 10.5,27.0 12.2,30.5 11.5,35.5 8.5,35.5 7.5,32.0' })
        ])
      }),
      Object.freeze({
        id: 'int_dashboard',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'complete_dashboard',
        pinX: 21,
        pinY: 21,
        labelX: 36,
        labelY: 8,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '15.5,26 21,15 37,19 48.5,27 47.5,49.5 34,43 29,46 16,33' })
        ])
      }),
      Object.freeze({
        id: 'int_infotainment_radio',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'infotainment_radio',
        pinX: 29.0,
        pinY: 29.0,
        labelX: 29,
        labelY: 57,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '26.5,21.5 33.8,23.5 33.0,40.5 24.5,39.5 25.0,30.0' })
        ])
      }),
      Object.freeze({
        id: 'int_dashboard_airbag',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'dashboard_airbag',
        pinX: 40.0,
        pinY: 28.5,
        labelX: 46,
        labelY: 18,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '34.5,23.5 45.5,27.0 45.0,34.5 34.2,31.5' })
        ])
      }),
      Object.freeze({
        id: 'int_glove_box',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'glove_box',
        pinX: 18,
        pinY: 49.5,
        labelX: 10,
        labelY: 57,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '11.5,48 18,42.5 24.5,46 22,57 12,51' }),
          Object.freeze({ points: '33.5,50 37,44.5 44,48 44.5,54 39,55.5' })
        ])
      }),
      Object.freeze({
        id: 'int_carpet',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'carpet_floor_mat',
        pinX: 30,
        pinY: 71,
        labelX: 35,
        labelY: 92,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '11,71 25,51.5 38,57 47,64 44,76 31,87 12,74' })
        ])
      }),
      Object.freeze({
        id: 'int_rubber_mats',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'rubber_floor_mats',
        pinX: 15,
        pinY: 86,
        labelX: 13,
        labelY: 95,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '4.5,81 11,76 18.5,80.5 11.5,88' }),
          Object.freeze({ points: '12.5,89 20,81.5 26,86.5 19.5,95.5' })
        ])
      }),
      Object.freeze({
        id: 'int_headliner',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'headliner',
        pinX: 73,
        pinY: 16,
        labelX: 60,
        labelY: 7,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '50.5,20 67,6 81,6 95.5,16 92,22 77,26 71.5,35.5 52,22' })
        ])
      }),
      Object.freeze({
        id: 'int_sun_visors',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'sun_visors',
        pinX: 66.5,
        pinY: 25.5,
        labelX: 50,
        labelY: 36,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '51.8,19.0 56.5,15.5 60.5,18.5 56.2,23.2' }),
          Object.freeze({ points: '62.2,26.0 67.5,22.2 72.5,26.2 67.5,31.2' })
        ])
      }),
      Object.freeze({
        id: 'int_parcel_shelf',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'rear_parcel_shelf',
        pinX: 85.5,
        pinY: 36,
        labelX: 89,
        labelY: 26,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '75,33 80,28.5 96,38 92,43.5 75.5,35' })
        ])
      }),
      Object.freeze({
        id: 'int_seat_set',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'seat_set',
        pinX: 74,
        pinY: 72,
        labelX: 57,
        labelY: 94,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '60,34 66,35 67,50 63,70 57,82 48,74 50,64 55,53' }),
          Object.freeze({ points: '77,42.5 83,45 84.5,64 82,86 73,96 64.5,88 65,77 72,62' })
        ])
      }),

      Object.freeze({
        id: 'int_center_console',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'center_console',
        pinX: 62.0,
        pinY: 77.0,
        labelX: 47,
        labelY: 85,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '58.0,72.5 64.5,68.5 67.5,73.5 63.0,84.5 58.8,81.0' })
        ])
      }),
      Object.freeze({
        id: 'int_seat_belt',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'seat_belt',
        pinX: 91,
        pinY: 68,
        labelX: 90,
        labelY: 47,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '91,48 93.5,49 94.5,85 90,87 86,88.5 85.5,82 90,56' })
        ])
      })
    ])
  }),

  fuel_filters: Object.freeze({
    id: 'fuel_filters',
    level: 2,
    categoryId: 'fuel_filters',
    imageUrl: '/assets/aistudio/Screenshot_2026-12-14_at_12.36.48_AM_a65f706b.png',
    aspectRatio: '2408 / 740',
    hideCalloutLabels: true,
    pins: Object.freeze([
      Object.freeze({
        id: 'fuel_tank',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_tank',
        pinX: 13.4,
        pinY: 49.0,
        labelX: 12.5,
        labelY: 88.5,
        cardBox: Object.freeze({ x: 8.1, y: 81.6, w: 8.8, h: 13.8 }),
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({
            points: '24.0,14.9 25.4,19.2 24.3,23.5 22.8,27.8 22.3,32.2 21.3,36.5 22.6,40.8 24.1,45.4 22.9,49.7 22.5,54.1 20.8,58.4 18.4,62.7 15.9,67.0 13.0,71.4 10.3,75.9 9.2,75.9 6.4,71.4 5.0,67.0 2.5,62.7 2.2,58.4 0.7,54.1 2.2,49.7 3.1,45.4 4.8,40.8 8.1,36.5 11.4,32.2 14.2,27.8 21.0,23.5 21.8,19.2 23.6,14.9'
          })
        ])
      }),
      Object.freeze({
        id: 'fuel_pump',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_pump',
        pinX: 35.0,
        pinY: 46.5,
        labelX: 34.5,
        labelY: 88.5,
        cardBox: Object.freeze({ x: 29.9, y: 81.6, w: 9.3, h: 13.8 }),
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({
            points: '40.9,14.3 42.2,18.6 38.0,23.2 38.7,27.6 38.7,32.2 37.7,36.5 37.5,41.1 37.6,45.4 37.9,50.0 37.9,54.3 37.8,58.9 37.8,63.2 37.4,67.8 35.0,72.2 32.6,76.8 32.2,76.8 30.1,72.2 27.9,67.8 29.0,63.2 32.8,58.9 32.8,54.3 32.8,50.0 33.0,45.4 33.2,41.1 33.0,36.5 31.9,32.2 31.9,27.6 34.1,23.2 38.9,18.6 40.9,14.3'
          })
        ])
      }),
      Object.freeze({
        id: 'fuel_level_sender',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_level_sender',
        pinX: 54.6,
        pinY: 43.0,
        labelX: 52.3,
        labelY: 88.5,
        cardBox: Object.freeze({ x: 46.0, y: 81.6, w: 12.5, h: 13.8 }),
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({
            points: '55.8,18.4 57.5,22.2 57.6,26.2 56.6,30.3 55.0,34.3 56.5,38.4 56.6,42.4 56.6,46.5 55.8,50.5 54.0,54.6 53.2,58.6 52.2,62.7 51.3,66.8 50.4,70.8 48.8,74.9 48.4,74.9 46.2,70.8 45.0,66.8 46.3,62.7 52.6,58.6 53.5,54.6 53.4,50.5 53.0,46.5 53.0,42.4 53.3,38.4 53.3,34.3 52.7,30.3 51.7,26.2 51.8,22.2 55.6,18.4'
          })
        ])
      }),
      Object.freeze({
        id: 'fuel_rail',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_rail',
        pinX: 71.2,
        pinY: 47.0,
        labelX: 70.8,
        labelY: 88.5,
        cardBox: Object.freeze({ x: 65.4, y: 81.6, w: 10.7, h: 13.8 }),
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({
            points: '76.9,22.7 77.5,25.9 77.8,29.2 80.2,32.4 79.3,35.9 78.2,39.2 78.3,42.4 77.6,45.9 74.7,49.2 73.8,52.4 70.6,55.7 69.6,59.2 66.4,62.4 65.7,65.7 65.1,69.2 64.5,69.2 62.0,65.7 61.6,62.4 62.5,59.2 64.7,55.7 65.3,52.4 65.5,49.2 69.9,45.9 71.8,42.4 73.0,39.2 73.3,35.9 74.0,32.4 75.1,29.2 75.4,25.9 76.1,22.7'
          })
        ])
      }),
      Object.freeze({
        id: 'fuel_injectors',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_injectors',
        pinX: 89.5,
        pinY: 52.5,
        labelX: 89.7,
        labelY: 88.5,
        cardBox: Object.freeze({ x: 84.4, y: 81.6, w: 10.6, h: 13.8 }),
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({
            points: '88.1,34.3 89.0,38.1 88.0,41.9 87.2,45.7 86.2,49.5 84.7,53.2 82.9,57.0 82.8,57.3 82.6,57.3 82.3,57.0 82.0,53.2 82.7,49.5 83.4,45.7 84.5,41.9 84.1,38.1 88.0,34.3'
          }),
          Object.freeze({
            points: '92.4,41.4 92.9,45.1 92.1,48.9 91.3,52.7 90.2,56.5 88.7,60.3 87.0,64.1 86.8,64.3 86.7,64.3 86.5,64.1 86.0,60.3 86.8,56.5 87.5,52.7 88.5,48.9 88.2,45.1 91.9,41.4'
          }),
          Object.freeze({
            points: '96.3,48.1 97.0,51.9 96.2,55.7 95.3,59.5 94.3,63.2 92.8,67.0 91.1,70.8 90.9,71.1 90.6,71.1 90.4,70.8 90.1,67.0 90.8,63.2 91.5,59.5 92.6,55.7 92.3,51.9 96.0,48.1'
          })
        ])
      })
    ])
  })
});

export const VISUAL_DIAGRAMS = RAW_BUILTIN_DIAGRAMS;

/**
 * Resolves a built-in diagram by id ("full_car" or categoryId) and hydrates every pin
 * directly from /product-categories.js (respecting SHOW_CONSUMABLES).
 */
export function getBuiltInDiagram(diagramId, { includeConsumables = SHOW_CONSUMABLES } = {}) {
  const raw = RAW_BUILTIN_DIAGRAMS[String(diagramId || '').trim()];
  if (!raw) return null;

  const resolvedPins = [];
  for (const pin of raw.pins) {
    if (pin.targetType === 'category') {
      const catRec = getCategoryRecord(pin.categoryId);
      if (!catRec) continue;
      resolvedPins.push({
        ...pin,
        name_ar: catRec.name_ar,
        name_en: catRec.name_en,
        category: catRec,
        part: null
      });
    } else {
      const catRec = getCategoryRecord(pin.categoryId);
      const partRec = getPartRecord(pin.partId, pin.categoryId);
      if (!catRec || !partRec) continue;
      if (!includeConsumables && Boolean(partRec.is_consumable)) continue;
      resolvedPins.push({
        ...pin,
        name_ar: pin.labelOverrideAr || partRec.name_ar,
        name_en: pin.labelOverrideEn || partRec.name_en,
        position_type: partRec.position_type,
        is_consumable: Boolean(partRec.is_consumable),
        category: catRec,
        part: partRec
      });
    }
  }

  return {
    ...raw,
    pins: resolvedPins
  };
}

/**
 * Returns catalog sub-parts in a category that are NOT individually pinned on the
 * category's diagram (e.g., "موتور كامل" & "كربراتير" for engine; "مساعد كامل",
 * "قطمة دركسيون كاملة", "خزنة زيت باور" for suspension), respecting SHOW_CONSUMABLES.
 */
export function getUnpinnedCategoryParts(categoryId, { includeConsumables = SHOW_CONSUMABLES } = {}) {
  const catRec = getCategoryRecord(categoryId);
  if (!catRec) return [];

  const diagram = getBuiltInDiagram(categoryId, { includeConsumables });
  const pinnedPartIds = new Set();
  for (const p of (diagram?.pins || [])) {
    if (p.partId) pinnedPartIds.add(p.partId);
    if (Array.isArray(p.variantPartIds)) {
      for (const variantId of p.variantPartIds) {
        if (variantId) pinnedPartIds.add(variantId);
      }
    }
  }

  return (catRec.parts || []).filter((part) => {
    if (!includeConsumables && Boolean(part.is_consumable)) return false;
    return !pinnedPartIds.has(part.id);
  });
}

export function getBuiltInDiagramIds() {
  return Object.keys(RAW_BUILTIN_DIAGRAMS);
}

export function hasBuiltInCategoryDiagram(categoryId) {
  const id = String(categoryId || '').trim();
  return Boolean(id && id !== FULL_CAR_DIAGRAM_ID && RAW_BUILTIN_DIAGRAMS[id]);
}

export function validateBuiltInDiagramsAgainstCatalog() {
  const warnings = [];
  for (const [diagId, diag] of Object.entries(RAW_BUILTIN_DIAGRAMS)) {
    if (diagId !== FULL_CAR_DIAGRAM_ID && !getCategoryRecord(diagId)) {
      warnings.push(`Diagram "${diagId}" does not match any catalog category.`);
    }
    for (const pin of diag.pins) {
      if (pin.targetType === 'category') {
        if (!getCategoryRecord(pin.categoryId)) {
          warnings.push(`Pin "${pin.id}" references unknown category "${pin.categoryId}".`);
        }
      } else {
        const part = getPartRecord(pin.partId, pin.categoryId);
        if (!part || part.category_id !== pin.categoryId) {
          warnings.push(`Pin "${pin.id}" references unknown part "${pin.partId}" in "${pin.categoryId}".`);
        }
        if (Array.isArray(pin.variantPartIds)) {
          for (const variantId of pin.variantPartIds) {
            const vPart = getPartRecord(variantId, pin.categoryId);
            if (!vPart || vPart.category_id !== pin.categoryId) {
              warnings.push(`Pin "${pin.id}" references unknown variant part "${variantId}" in "${pin.categoryId}".`);
            }
          }
        }
      }
      if (!Array.isArray(pin.hitZones) || pin.hitZones.length === 0) {
        warnings.push(`Pin "${pin.id}" is missing clickable hitZones.`);
      } else {
        for (const zone of pin.hitZones) {
          const pts = String(zone?.points || '').trim().split(/\s+/).filter(Boolean);
          if (pts.length < 3) {
            warnings.push(`Pin "${pin.id}" has a hitZone with fewer than 3 points.`);
            continue;
          }
          for (const pair of pts) {
            const [xStr, yStr] = pair.split(',');
            const x = Number(xStr);
            const y = Number(yStr);
            if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) {
              warnings.push(`Pin "${pin.id}" has out-of-range hitZone point "${pair}".`);
            }
          }
        }
      }
    }
  }
  const fullCarCats = new Set((RAW_BUILTIN_DIAGRAMS[FULL_CAR_DIAGRAM_ID]?.pins || []).map((p) => p.categoryId));
  for (const cat of CATALOG_CATEGORIES) {
    if (!fullCarCats.has(cat.id)) {
      warnings.push(`Full car diagram is missing category "${cat.id}".`);
    }
  }
  return warnings;
}
