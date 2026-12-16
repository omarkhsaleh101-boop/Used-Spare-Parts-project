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
        pinX: 11.8,
        pinY: 56,
        labelX: 11.2,
        labelY: 31.3,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '11.0,51.0 13.0,50.8 13.2,59.0 11.0,58.0', subLabel: 'كشاف أمامي', subLabelEn: 'Headlight' }),
          Object.freeze({ points: '25.8,60.2 39.5,56.5 40.0,61.5 34.5,65.2 27.5,65.8 25.2,63.2', subLabel: 'كشاف أمامي', subLabelEn: 'Headlight' }),
          Object.freeze({ points: '27.0,77.8 34.2,77.5 34.8,81.5 27.0,81.5', subLabel: 'فانوس شبورة', subLabelEn: 'Fog Light' }),
          Object.freeze({ points: '88.8,31.8 90.8,31.2 91.2,39.0 89.2,39.5', subLabel: 'فانوس خلفي', subLabelEn: 'Taillight' }),
          Object.freeze({ points: '58.2,35.5 60.5,33.5 64.5,33.5 65.2,37.2 62.5,39.5 58.2,38.8', subLabel: 'مراية باب', subLabelEn: 'Side Mirror' })
        ])
      }),
      Object.freeze({
        id: 'fc_engine',
        targetType: 'category',
        categoryId: 'engine_transmission_drivetrain',
        pinX: 30,
        pinY: 45.5,
        labelX: 22.6,
        labelY: 11.5,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '22.8,43.0 29.5,38.2 37.5,41.0 38.5,50.5 31.2,53.8 23.0,53.0', subLabel: 'المحرك (موتور)', subLabelEn: 'Engine' }),
          Object.freeze({ points: '44.5,55.5 52.5,52.8 53.2,59.0 46.0,63.0 43.5,59.8', subLabel: 'الفتيس', subLabelEn: 'Transmission' }),
          Object.freeze({ points: '53.2,57.5 69.5,49.5 70.5,52.2 54.0,60.0', subLabel: 'عمود كردان', subLabelEn: 'Driveshaft' }),
          Object.freeze({ points: '69.2,45.5 73.5,42.5 75.8,48.2 73.8,52.8 69.8,51.5', subLabel: 'دفرنسيل وكارونة', subLabelEn: 'Differential & Crown' }),
          Object.freeze({ points: '75.5,46.0 82.8,42.5 83.2,45.5 76.2,49.2', subLabel: 'شكمان وعادم', subLabelEn: 'Exhaust & Muffler' })
        ])
      }),
      Object.freeze({
        id: 'fc_electrical',
        targetType: 'category',
        categoryId: 'electrical_controls',
        pinX: 38.8,
        pinY: 51.7,
        labelX: 40.2,
        labelY: 6.5,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '36.0,49.2 40.5,47.2 41.2,54.2 36.5,56.2', subLabel: 'بطارية', subLabelEn: 'Battery' }),
          Object.freeze({ points: '30.8,53.2 35.2,51.8 35.8,57.5 31.2,59.2', subLabel: 'دينامو ومارش', subLabelEn: 'Alternator & Starter' })
        ])
      }),
      Object.freeze({
        id: 'fc_interior',
        targetType: 'category',
        categoryId: 'interior_cabin',
        pinX: 53.8,
        pinY: 25.7,
        labelX: 61.4,
        labelY: 4.6,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '34.2,29.5 41.8,18.0 54.5,12.5 72.5,13.8 82.5,22.5 80.5,29.2 70.5,34.2 67.5,55.2 57.2,65.2 53.2,56.2 55.0,39.5 48.5,37.5 36.2,33.5', subLabel: 'تابلوه وكراسي', subLabelEn: 'Dashboard & Seats' })
        ])
      }),
      Object.freeze({
        id: 'fc_fuel',
        targetType: 'category',
        categoryId: 'fuel_filters',
        pinX: 79.3,
        pinY: 37.6,
        labelX: 87.4,
        labelY: 10.6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '74.0,35.2 80.8,33.0 84.8,36.2 83.8,42.8 77.5,43.8 74.0,40.2', subLabel: 'خزان وطلمبة وقود', subLabelEn: 'Fuel Tank & Pump' }),
          Object.freeze({ points: '84.5,34.5 89.8,31.5 90.2,34.5 84.8,37.5', subLabel: 'ماسورة وغطاء الوقود', subLabelEn: 'Fuel Filler Neck' })
        ])
      }),
      Object.freeze({
        id: 'fc_suspension',
        targetType: 'category',
        categoryId: 'suspension_steering',
        pinX: 44.3,
        pinY: 56,
        labelX: 53.6,
        labelY: 91,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '20.8,36.2 24.5,36.2 24.5,42.8 20.8,42.8', subLabel: 'مساعد أمامي شمال', subLabelEn: 'Front Left Strut' }),
          Object.freeze({ points: '41.8,45.8 45.8,45.8 45.6,70.5 41.8,70.5', subLabel: 'مساعد أمامي يمين', subLabelEn: 'Front Right Strut' }),
          Object.freeze({ points: '35.2,72.0 42.8,69.0 43.4,74.2 35.8,76.2', subLabel: 'مقص أمامي', subLabelEn: 'Front Control Arm' }),
          Object.freeze({ points: '35.8,65.0 42.2,63.2 42.6,68.0 35.8,68.8', subLabel: 'اسكترا وتيش دركسيون', subLabelEn: 'Steering Rack & Tie Rod' }),
          Object.freeze({ points: '81.0,35.8 84.0,35.8 84.0,51.2 81.0,51.2', subLabel: 'مساعد خلفي', subLabelEn: 'Rear Strut' }),
          Object.freeze({ points: '74.0,54.0 82.0,51.0 82.4,55.2 74.5,58.2', subLabel: 'مقص خلفي', subLabelEn: 'Rear Control Arm' })
        ])
      }),
      Object.freeze({
        id: 'fc_body',
        targetType: 'category',
        categoryId: 'body_exterior',
        pinX: 68.4,
        pinY: 63.1,
        labelX: 79.4,
        labelY: 84.6,
        hitLayer: 1,
        hitZones: Object.freeze([
          Object.freeze({ points: '13.2,46.5 23.0,34.5 34.5,32.0 48.2,38.5 45.5,47.0 35.2,40.5 23.0,40.5 14.8,50.5', subLabel: 'كبوت ورفرف', subLabelEn: 'Hood & Front Fender' }),
          Object.freeze({ points: '10.2,56.5 15.2,52.8 23.5,56.5 24.5,68.2 37.8,76.2 38.8,83.5 25.8,83.8 13.5,76.2 10.2,67.5', subLabel: 'إكصدام أمامي وشبكة', subLabelEn: 'Front Bumper & Grille' }),
          Object.freeze({ points: '53.2,41.0 64.8,34.2 76.2,32.8 75.2,55.8 64.8,63.8 52.2,70.5', subLabel: 'أبواب جانبية', subLabelEn: 'Side Doors' }),
          Object.freeze({ points: '53.2,71.2 75.8,56.2 76.8,59.8 54.2,75.5', subLabel: 'عتب جانبي', subLabelEn: 'Side Skirt / Rocker Panel' }),
          Object.freeze({ points: '77.5,22.8 86.8,23.8 92.2,31.0 91.2,43.8 85.0,44.5 78.2,34.8', subLabel: 'رفرف خلفي وشنطة', subLabelEn: 'Rear Quarter & Trunk' })
        ])
      }),
      Object.freeze({
        id: 'fc_brakes',
        targetType: 'category',
        categoryId: 'brakes',
        pinX: 85,
        pinY: 52.6,
        labelX: 92,
        labelY: 74,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '41.2,70.0 45.8,68.2 46.8,77.2 42.5,79.2 40.8,74.2', subLabel: 'فرامل أمامية', subLabelEn: 'Front Brakes' }),
          Object.freeze({ points: '83.2,48.5 87.2,48.5 87.6,56.0 83.8,58.0 82.5,53.2', subLabel: 'فرامل خلفية', subLabelEn: 'Rear Brakes' })
        ])
      }),
      Object.freeze({
        id: 'fc_ac',
        targetType: 'category',
        categoryId: 'air_conditioning',
        pinX: 30.9,
        pinY: 70.8,
        labelX: 26.1,
        labelY: 92.1,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '27.2,66.2 33.5,65.0 33.8,74.8 27.2,75.5', subLabel: 'سربنتينة ومكونات التكييف', subLabelEn: 'A/C Condenser & Lines' })
        ])
      }),
      Object.freeze({
        id: 'fc_cooling',
        targetType: 'category',
        categoryId: 'cooling_system',
        pinX: 20.1,
        pinY: 62.6,
        labelX: 10.7,
        labelY: 81.9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '15.2,52.8 24.8,54.8 24.6,72.0 15.2,70.0', subLabel: 'رادياتير ومروحة', subLabelEn: 'Radiator & Fan' })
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
        pinX: 6.8,
        pinY: 24.6,
        labelX: 8.6,
        labelY: 10.3,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '9.8,18.9 9.8,25.0 9.1,24.7 8.8,29.5 5.2,29.5 3.7,27.1 3.6,22.6 4.3,21.0 6.0,20.5 7.6,22.4 8.3,22.1 9.4,24.2' })
        ])
      }),
      Object.freeze({
        id: 'eng_manifold',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'manifold',
        pinX: 17.9,
        pinY: 23.7,
        labelX: 21.2,
        labelY: 7.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '18.6,15.5 20.2,17.1 21.6,22.4 22.9,21.6 23.8,22.9 23.4,29.0 22.0,31.1 14.4,35.1 12.8,33.5 14.4,28.7 13.4,26.3 11.9,27.1 9.2,24.5 8.9,29.2 9.5,19.4 13.4,17.6 14.0,16.5 15.6,16.8' })
        ])
      }),
      Object.freeze({
        id: 'eng_cylinder_head',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'cylinder_head',
        pinX: 38.5,
        pinY: 16.5,
        labelX: 42.9,
        labelY: 6.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '37.1,8.7 38.9,9.3 39.7,10.6 41.6,10.8 43.4,16.9 42.0,18.5 30.1,24.9 28.2,24.3 26.3,21.7 24.9,21.2 24.0,19.6 24.6,15.6 26.4,13.0 27.5,13.8 31.8,10.6' })
        ])
      }),
      Object.freeze({
        id: 'eng_camshaft',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'camshaft',
        pinX: 32.5,
        pinY: 31.5,
        labelX: 31.5,
        labelY: 6.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '38.3,22.2 40.7,25.1 41.9,24.6 44.0,27.8 42.5,32.0 42.5,35.2 33.6,41.3 29.7,42.3 28.3,42.3 24.9,38.9 24.9,29.4' })
        ])
      }),
      Object.freeze({
        id: 'eng_turbocharger',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'turbocharger',
        pinX: 49,
        pinY: 17.6,
        labelX: 55.8,
        labelY: 7.5,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '46.6,10.3 47.8,12.4 49.3,11.1 51.2,11.6 52.4,15.9 54.2,14.3 55.4,14.6 55.8,18.5 52.4,25.9 51.6,27.8 49.4,24.1 49.9,20.4 47.0,22.8 44.5,19.3 44.9,13.0 45.7,13.0' })
        ])
      }),
      Object.freeze({
        id: 'eng_short_block',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'short_block',
        pinX: 33,
        pinY: 55.7,
        labelX: 15,
        labelY: 42.5,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '37.9,39.8 43.3,44.3 42.7,47.0 44.6,53.6 46.3,45.9 46.3,58.6 45.1,56.5 45.2,64.7 44.0,66.0 40.8,66.0 38.5,67.9 43.6,73.4 43.6,74.7 40.8,74.7 27.4,74.7 28.4,73.4 24.0,67.9 24.3,63.4 22.5,58.3 24.9,47.5 27.1,47.0' })
        ])
      }),
      Object.freeze({
        id: 'eng_timing_belt',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'timing_belt',
        pinX: 16.9,
        pinY: 60.7,
        labelX: 7.5,
        labelY: 60.8,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '15.9,49.5 17.1,50.3 18.3,53.2 19.8,65.3 22.0,65.1 23.7,68.0 23.7,73.8 22.5,75.4 20.2,74.1 16.4,77.2 15.0,74.1 16.4,65.3 14.1,56.6 14.1,51.3' })
        ])
      }),
      Object.freeze({
        id: 'eng_oil_pump',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'oil_pump',
        pinX: 21.9,
        pinY: 70.8,
        labelX: 10.3,
        labelY: 83.2,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '19.6,63.2 19.9,65.6 22.0,65.1 23.7,68.0 24.0,72.5 22.8,75.1 21.7,75.4 20.7,73.8 19.6,74.9' })
        ])
      }),
      Object.freeze({
        id: 'eng_oil_pan',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'oil_pan',
        pinX: 33.9,
        pinY: 78.7,
        labelX: 27.7,
        labelY: 92,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '26.9,71.2 41.6,71.2 43.8,74.3 41.7,78.3 38.0,80.7 34.9,87.0 32.7,88.6 28.6,88.6 25.5,84.7 24.2,78.3 24.8,76.5 28.3,73.8' })
        ])
      }),
      Object.freeze({
        id: 'eng_engine_mounts',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'engine_mounts',
        pinX: 47,
        pinY: 73.7,
        labelX: 47.5,
        labelY: 92,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '47.3,68.3 49.9,73.0 51.0,77.8 50.4,78.8 48.2,78.8 47.0,78.8 44.6,75.9 45.1,71.4' }),
          Object.freeze({ points: '41.0,81.2 44.7,81.7 44.7,83.9 46.1,86.0 43.8,87.8 41.3,90.2 39.5,88.6' })
        ])
      }),
      Object.freeze({
        id: 'eng_clutch_kit',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'clutch_kit',
        pinX: 48.4,
        pinY: 53.2,
        labelX: 56.1,
        labelY: 82.7,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '50.7,43.8 53.3,47.5 53.3,59.4 52.0,60.2 50.8,62.6 48.9,62.6 45.8,57.3 45.6,48.0 47.7,44.3 49.3,44.8' })
        ])
      }),
      Object.freeze({
        id: 'eng_flywheel',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'flywheel',
        pinX: 53.2,
        pinY: 54.2,
        labelX: 69.6,
        labelY: 77.5,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '54.8,41.1 54.6,56.0 50.9,62.6 50.1,62.6 50.1,58.6 50.1,44.0 51.9,44.8 54.0,48.8 53.7,43.5' })
        ])
      }),
      Object.freeze({
        id: 'eng_transmission',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'automatic_transmission',
        variantPartIds: Object.freeze(['automatic_transmission','manual_transmission']),
        labelOverrideAr: 'فتيس',
        labelOverrideEn: 'Transmission',
        pinX: 61.5,
        pinY: 46.6,
        labelX: 71.4,
        labelY: 64.9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '65.1,29.2 66.7,32.1 66.4,35.8 68.5,35.6 68.8,36.9 70.9,36.1 70.9,41.1 70.2,41.7 68.7,52.0 66.1,55.7 62.6,58.6 60.3,57.8 59.2,59.4 56.8,57.5 54.8,52.2 54.4,53.0 53.6,58.9 53.6,48.5 54.7,40.3 56.5,37.7 60.0,39.0 60.6,35.1 58.4,36.4 57.8,35.3 60.0,33.7 61.1,30.8 62.3,32.1 63.0,30.0 63.8,31.6' })
        ])
      }),
      Object.freeze({
        id: 'eng_driveshaft',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'driveshaft',
        pinX: 75.1,
        pinY: 34.5,
        labelX: 82.2,
        labelY: 53.6,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '80.8,28.2 81.4,28.2 81.4,34.3 78.7,35.1 75.4,37.4 75.3,38.8 74.7,38.0 71.9,40.1 70.4,41.4 69.8,43.8 68.6,43.8 68.6,36.4 69.6,36.9 73.4,34.8 79.3,30.3' })
        ])
      }),
      Object.freeze({
        id: 'eng_complete_differential',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'complete_differential',
        pinX: 84.6,
        pinY: 23.5,
        labelX: 88,
        labelY: 10.3,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '74.5,18.8 79.1,22.0 82.5,22.0 85.2,20.1 87.9,22.5 89.1,22.2 89.8,23.5 89.1,25.1 89.8,27.8 92.0,31.0 97.5,35.4 96.7,36.8 91.6,33.1 89.4,33.1 88.2,32.8 86.1,34.1 84.0,33.6 80.1,34.4 76.1,37.6 73.1,38.4 73.3,34.7 77.9,31.5 80.9,28.0 78.9,24.1 74.5,20.9' })
        ])
      }),
      Object.freeze({
        id: 'eng_differential_crown_pinion',
        targetType: 'part',
        categoryId: 'engine_transmission_drivetrain',
        partId: 'differential_crown_pinion',
        pinX: 85.9,
        pinY: 28.3,
        labelX: 91.9,
        labelY: 39.9,
        hitLayer: 5,
        hitZones: Object.freeze([
          Object.freeze({ points: '81.1,22.2 88.8,22.5 88.5,32.8 86.8,33.9 81.1,33.9' })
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
        pinX: 32.5,
        pinY: 8,
        labelX: 18,
        labelY: 9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '33.8,4.8 35.6,8.2 36.2,11.6 35.6,12.4 32.3,13.2 31.1,11.9 29.2,11.1 29.0,9.3 29.6,7.4 30.5,7.9 31.7,6.3 33.5,6.3' })
        ])
      }),
      Object.freeze({
        id: 'susp_coil_spring',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'coil_spring',
        pinX: 32.5,
        pinY: 24,
        labelX: 17,
        labelY: 22,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '31.5,13.8 34.4,14.0 35.9,15.9 35.6,34.7 34.5,36.2 33.5,36.0 33.8,37.3 32.6,37.3 32.4,36.2 32.3,37.3 31.2,37.3 31.2,36.0 29.5,34.4 29.9,29.9 29.5,27.5 30.1,26.5 29.6,25.4 30.1,23.3 29.6,15.9 30.2,14.6' })
        ])
      }),
      Object.freeze({
        id: 'susp_shock_absorber',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'shock_absorber',
        pinX: 32,
        pinY: 50,
        labelX: 15,
        labelY: 34,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '32.0,36.2 32.3,37.6 32.7,36.2 33.9,37.3 33.9,39.4 35.9,41.5 35.9,43.4 33.8,45.5 33.9,46.6 35.1,47.4 35.1,50.5 33.8,51.1 33.8,56.6 34.8,56.6 34.8,59.5 33.8,60.1 33.5,63.2 31.2,64.3 30.5,62.7 29.8,63.0 29.5,62.2 29.9,53.7 31.1,52.6 31.2,45.8 31.0,44.4 29.0,43.4 28.3,40.5 29.3,39.2 31.0,38.9 31.1,37.3' })
        ])
      }),
      Object.freeze({
        id: 'susp_tie_rod_ends',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'tie_rod_ends',
        pinX: 17.5,
        pinY: 46,
        labelX: 9,
        labelY: 31,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '14.4,37.8 15.3,39.2 15.0,41.0 16.1,44.4 22.5,48.7 22.3,51.3 21.6,51.3 19.8,49.5 18.9,49.5 16.2,46.8 13.7,46.8 13.2,42.9 14.0,41.0 13.8,38.6' })
        ])
      }),
      Object.freeze({
        id: 'susp_sway_bar_link',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'sway_bar_link',
        pinX: 25,
        pinY: 45,
        labelX: 9,
        labelY: 55,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '23.2,35.2 24.0,35.2 24.1,35.7 25.4,35.2 26.5,36.5 26.5,38.4 25.9,39.2 25.7,51.3 26.5,52.1 26.0,54.8 24.4,54.5 24.1,53.2 23.1,52.1 23.4,50.5 24.0,51.1 25.0,50.5 25.0,39.4 23.1,36.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_subframe',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'subframe',
        pinX: 33,
        pinY: 75,
        labelX: 11,
        labelY: 89,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '24.0,59.3 25.6,59.3 27.5,62.4 28.1,70.1 30.1,74.1 35.0,77.8 36.8,78.3 38.5,77.0 40.9,77.2 44.8,75.7 49.9,76.2 49.9,81.2 46.1,81.2 43.0,84.1 43.2,84.7 48.8,86.2 52.2,81.2 53.6,80.7 55.8,81.0 56.0,83.1 53.3,82.8 51.2,85.7 46.9,87.8 41.7,86.8 40.9,88.4 37.8,88.1 27.2,79.1 24.9,78.8 21.6,75.9 19.3,75.4 19.0,69.6 21.6,69.3 24.1,66.1 23.2,64.0 23.2,60.6' })
        ])
      }),
      Object.freeze({
        id: 'susp_sway_bar',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'sway_bar',
        pinX: 36,
        pinY: 91,
        labelX: 48,
        labelY: 95,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '14.5,54.2 15.8,54.2 17.5,57.2 17.8,62.0 15.8,67.5 14.2,71.8 14.8,75.5 18.8,79.2 27.5,84.0 34.0,89.8 36.8,89.0 39.2,88.8 41.2,91.0 43.2,88.8 45.2,84.5 50.2,85.0 53.8,82.5 55.2,79.8 56.2,80.2 56.0,82.2 53.8,84.5 50.2,87.0 45.5,86.8 43.0,92.2 40.5,93.2 37.5,91.5 34.0,92.2 26.5,85.8 17.8,81.2 13.5,76.5 13.0,71.2 15.0,65.8 16.8,61.0 16.0,57.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_steering_rack',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'steering_rack',
        pinX: 50,
        pinY: 57,
        labelX: 59,
        labelY: 88,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '36.6,45.0 39.0,46.6 42.1,46.3 45.7,48.9 46.4,50.3 47.0,48.7 47.9,48.7 48.7,51.9 51.8,54.2 53.1,53.7 55.4,55.6 56.1,52.6 60.1,52.6 59.7,55.3 60.3,57.7 59.4,59.0 62.9,61.4 64.9,65.3 67.4,67.2 69.8,68.8 70.1,67.2 70.8,67.2 71.4,70.9 71.0,72.2 70.1,72.2 69.2,70.1 64.4,66.4 62.1,66.9 59.2,64.8 57.3,66.9 56.0,66.7 56.1,63.0 55.4,63.0 54.5,61.1 47.9,55.8 47.2,55.8 45.2,57.9 44.0,57.7 44.0,53.7 40.5,51.3 38.8,47.9 36.8,46.6' })
        ])
      }),
      Object.freeze({
        id: 'susp_steering_column',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'steering_column',
        pinX: 66,
        pinY: 28,
        labelX: 53,
        labelY: 13,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '73.1,11.1 73.8,11.6 73.8,12.7 72.2,17.7 73.4,20.6 73.1,22.2 72.8,22.8 71.4,22.5 70.8,24.1 70.1,24.1 67.7,32.0 66.1,33.3 63.2,40.7 62.9,43.4 59.8,43.4 60.6,41.0 62.2,39.2 64.9,31.7 65.2,28.0 66.2,27.0 68.6,20.6 68.2,16.9 68.8,15.9 70.2,16.7' })
        ])
      }),
      Object.freeze({
        id: 'susp_steering_shaft_u_joint',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'steering_shaft_u_joint',
        pinX: 60,
        pinY: 47,
        labelX: 48,
        labelY: 25,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '60.6,41.3 63.2,41.5 61.8,47.6 60.0,50.3 59.8,54.2 56.0,54.5 56.2,52.4 57.1,52.6 57.9,51.1 58.8,50.8 59.2,45.8' })
        ])
      }),
      Object.freeze({
        id: 'susp_power_steering_pump',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'power_steering_pump',
        pinX: 66.5,
        pinY: 46,
        labelX: 79,
        labelY: 30,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '67.0,38.6 68.2,38.9 68.5,40.7 69.3,41.3 70.2,45.2 70.2,48.9 69.8,50.8 67.1,53.7 65.6,53.7 65.2,54.2 63.8,52.4 63.2,52.6 62.9,52.1 63.1,48.4 64.0,47.4 64.3,45.2 65.6,44.2 65.6,41.5' })
        ])
      }),
      Object.freeze({
        id: 'susp_wheel_hub',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'wheel_hub',
        pinX: 87.5,
        pinY: 70,
        labelX: 91,
        labelY: 47,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '82.4,62.4 83.3,63.0 84.8,66.4 85.3,65.9 86.8,66.4 87.5,64.3 87.9,64.8 89.3,64.8 90.3,66.1 90.6,68.3 91.2,68.8 90.2,73.3 90.5,75.4 89.4,75.4 87.9,77.5 86.2,76.7 85.0,74.6 85.0,72.5 84.5,72.5 83.9,70.6 82.4,70.9' })
        ])
      }),
      Object.freeze({
        id: 'susp_cv_axle',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'cv_axle',
        pinX: 76,
        pinY: 63,
        labelX: 86,
        labelY: 57,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '67.6,55.0 69.6,56.1 70.4,55.3 72.5,55.8 74.3,59.8 77.7,62.4 82.4,62.4 82.3,71.2 80.4,70.1 76.9,64.3 74.0,62.2 71.0,62.4 69.9,61.6 68.9,58.7 67.1,57.1' })
        ])
      }),
      Object.freeze({
        id: 'susp_control_arm',
        targetType: 'part',
        categoryId: 'suspension_steering',
        partId: 'control_arm',
        pinX: 75,
        pinY: 78,
        labelX: 88,
        labelY: 91,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '75.1,67.5 76.3,68.0 77.5,72.2 81.4,78.6 83.5,81.0 85.1,81.5 85.3,85.4 84.5,86.5 83.0,86.5 82.1,85.2 79.0,84.1 69.3,83.3 66.2,83.3 65.5,83.9 64.4,82.5 64.1,80.2 65.8,77.8 68.5,78.6 74.1,73.5 73.5,69.6' })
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
        pinX: 11.8,
        pinY: 53.3,
        labelX: 12.9,
        labelY: 17.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '12.1,32.9 13.5,33.5 16.7,38.5 19.0,48.8 20.3,51.7 21.4,51.5 22.2,53.3 20.5,54.1 19.1,57.5 18.1,64.4 18.7,65.2 17.8,65.7 17.0,68.4 14.7,72.1 11.7,73.7 6.9,71.0 4.1,65.5 2.6,57.5 2.6,48.0 3.9,41.1 6.0,36.6 8.4,34.3' })
        ])
      }),
      Object.freeze({
        id: 'brk_master_cylinder',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_master_cylinder',
        pinX: 31.2,
        pinY: 52.1,
        labelX: 31.5,
        labelY: 15.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '32.6,33.5 34.5,35.6 35.3,39.3 35.0,57.3 36.9,57.8 38.5,60.2 39.6,59.4 40.8,63.4 40.6,65.2 39.1,66.3 36.2,71.6 34.8,71.6 32.4,69.4 31.0,68.7 29.8,65.5 28.1,64.7 27.4,65.2 27.1,64.2 24.3,62.8 22.8,60.4 22.6,58.3 25.7,54.1 25.1,45.6 25.7,38.5 28.3,36.6 29.2,34.5' })
        ])
      }),
      Object.freeze({
        id: 'brk_rotor',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_rotor',
        pinX: 51,
        pinY: 53.2,
        labelX: 50.7,
        labelY: 13.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '50.0,29.6 50.3,32.0 53.7,32.3 56.7,33.9 59.8,40.2 61.2,48.7 60.4,62.4 57.0,71.4 52.1,74.6 47.5,73.3 45.4,71.2 42.6,65.3 41.2,65.3 42.4,65.1 41.2,57.1 41.2,50.0 43.2,40.5 46.4,34.9 49.7,32.3' })
        ])
      }),
      Object.freeze({
        id: 'brk_pads',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_pads',
        pinX: 71.4,
        pinY: 53.3,
        labelX: 70.8,
        labelY: 89.6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '66.9,35.4 69.0,35.4 69.6,36.5 69.0,39.9 71.1,44.7 71.1,63.2 70.8,65.3 69.0,67.2 69.6,70.4 68.5,71.4 66.9,71.4 65.0,63.8 63.8,63.5 62.9,61.6 64.2,57.7 64.2,50.5 62.9,45.5 63.6,43.9 65.0,43.4' }),
          Object.freeze({ points: '73.7,35.4 75.7,35.4 77.6,43.4 79.7,45.2 78.3,49.5 78.3,57.7 79.5,59.5 79.7,61.9 79.1,63.2 77.6,63.8 75.8,71.4 73.4,71.2 73.6,66.9 72.1,65.3 71.8,63.5 70.9,63.2 70.3,65.3 70.3,42.6 71.1,44.7 71.7,44.4 73.6,39.9 73.0,36.5' })
        ])
      }),
      Object.freeze({
        id: 'brk_caliper',
        targetType: 'part',
        categoryId: 'brakes',
        partId: 'brake_caliper',
        pinX: 89.1,
        pinY: 53.3,
        labelX: 89.1,
        labelY: 17.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '89.4,32.9 92.8,34.5 96.1,40.3 96.9,59.7 95.3,67.9 93.4,72.9 90.4,74.2 87.9,74.2 85.3,67.6 82.4,66.8 80.9,65.2 83.1,56.7 82.8,48.0 81.2,45.4 81.0,43.0 81.9,40.6 84.9,39.6 86.8,34.0' })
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
        pinX: 20,
        pinY: 28,
        labelX: 18,
        labelY: 6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '30.5,8.7 31.8,9.3 31.5,11.4 32.1,11.9 32.1,13.8 31.4,14.6 32.3,16.1 32.3,18.3 31.2,19.6 31.2,29.9 32.7,31.5 32.4,33.6 31.2,33.9 30.7,38.6 29.0,37.8 12.2,45.2 11.5,45.0 11.2,45.8 10.0,45.5 9.7,47.1 8.9,47.4 7.9,44.7 8.5,38.9 7.0,38.4 7.1,35.7 8.3,35.2 8.3,25.9 6.8,25.1 6.8,22.2 8.2,21.4 7.3,19.0 8.0,14.0 8.8,13.8 9.4,15.9 9.5,15.3 10.7,15.6 28.4,11.6 28.6,11.1 29.9,11.4 29.9,9.0' })
        ])
      }),
      Object.freeze({
        id: 'cool_radiator_fan',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'radiator_fan',
        pinX: 50.5,
        pinY: 28,
        labelX: 50,
        labelY: 6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '41.1,11.1 60.0,11.1 60.3,11.6 60.3,16.7 61.9,16.9 61.9,19.3 60.3,20.9 60.3,33.1 61.9,34.7 61.9,37.0 60.3,37.8 59.8,45.0 41.1,45.0 40.8,44.4 40.6,37.8 39.0,37.0 39.0,34.9 40.6,33.6 40.6,20.9 39.0,19.0 39.0,17.2 40.6,16.7' })
        ])
      }),
      Object.freeze({
        id: 'cool_expansion_tank',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'coolant_expansion_tank',
        pinX: 81,
        pinY: 28,
        labelX: 82,
        labelY: 6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '79.3,12.4 82.4,12.7 83.8,15.3 88.2,17.2 89.0,18.8 89.7,25.4 88.4,38.4 89.7,39.2 89.9,41.0 89.0,41.5 86.5,40.2 84.1,42.9 82.9,42.9 80.2,41.3 79.9,44.4 79.0,44.2 78.7,40.5 74.6,37.6 74.0,28.0 73.4,27.2 73.8,23.8 71.9,22.5 72.0,20.9 73.8,21.2 74.6,18.0 77.5,15.6 77.8,13.8' })
        ])
      }),
      Object.freeze({
        id: 'cool_cooler',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'cooler',
        pinX: 20,
        pinY: 72,
        labelX: 20,
        labelY: 94,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '26.6,56.9 27.8,57.1 27.8,59.5 29.3,61.1 28.7,63.2 28.7,74.3 29.9,75.7 29.9,77.0 28.0,77.8 27.4,78.8 14.6,84.9 13.5,84.7 10.3,86.0 9.1,83.1 10.6,81.7 10.6,69.0 9.8,66.4 11.2,65.3 11.0,63.5 12.5,63.0 13.2,64.3 25.1,59.3 26.3,59.5' })
        ])
      }),
      Object.freeze({
        id: 'cool_hoses',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'radiator_hoses',
        pinX: 50.5,
        pinY: 71,
        labelX: 51,
        labelY: 94,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '48.1,57.7 50.4,57.7 51.9,58.5 57.7,63.5 58.6,63.5 61.2,61.1 62.1,62.4 62.4,65.1 59.5,68.3 57.3,68.5 51.2,63.5 48.4,63.0 40.3,72.0 39.1,70.4 38.8,67.7 45.1,60.1' }),
          Object.freeze({ points: '50.6,71.7 54.5,72.2 59.4,78.0 62.5,79.1 62.8,82.0 62.1,84.1 58.3,82.5 54.3,77.5 52.7,76.5 50.3,77.0 46.9,81.5 45.1,82.8 42.3,83.1 39.1,82.3 38.8,78.6 39.4,77.2 44.3,78.0 48.2,73.3' })
        ])
      }),
      Object.freeze({
        id: 'cool_water_pump',
        targetType: 'part',
        categoryId: 'cooling_system',
        partId: 'water_pump',
        pinX: 81.5,
        pinY: 71,
        labelX: 82,
        labelY: 94,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '83.2,56.3 85.0,56.9 85.3,57.7 84.8,61.6 85.9,63.0 85.6,66.1 87.1,65.1 89.6,66.1 90.8,67.5 91.4,69.6 90.9,78.6 90.0,81.5 87.6,84.7 84.2,82.8 82.9,78.6 79.9,80.7 79.0,83.3 77.7,82.8 77.1,80.7 76.0,81.5 74.9,81.2 73.2,78.8 72.3,75.4 72.3,70.6 73.1,68.5 74.1,67.7 75.7,68.0 76.0,64.6 78.1,63.0 78.7,60.1 79.9,60.1 80.7,57.7' })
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
        pinX: 30.1,
        pinY: 34,
        labelX: 24.3,
        labelY: 9.3,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '34.6,27.1 35.8,27.9 35.8,31.6 35.2,29.0 31.0,31.1 32.4,32.9 33.0,39.6 31.5,43.5 34.0,43.3 34.3,44.8 35.8,45.6 31.3,45.6 31.5,44.8 31.3,44.0 30.7,44.6 29.7,43.8 30.0,45.6 24.6,45.6 24.6,32.1 26.6,30.8 28.2,32.7 29.1,29.8 30.1,30.0' })
        ])
      }),
      Object.freeze({
        id: 'ac_compressor_bracket',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_compressor_bracket',
        pinX: 25.4,
        pinY: 35.6,
        labelX: 14.3,
        labelY: 17.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '28.8,30.2 28.8,43.7 23.7,43.7 23.3,41.8 22.8,41.3 22.1,43.4 22.7,34.1 26.3,30.7 28.2,32.5' })
        ])
      }),
      Object.freeze({
        id: 'ac_condenser',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_condenser',
        pinX: 24.7,
        pinY: 65.9,
        labelX: 13.6,
        labelY: 88.2,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '16.1,48.1 16.7,49.2 17.3,48.1 19.0,48.1 26.4,53.7 26.9,52.9 25.4,48.1 26.4,48.1 28.3,54.8 30.0,56.3 31.2,55.6 31.2,51.1 30.0,48.1 37.3,48.1 37.3,64.8 35.0,64.8 34.9,65.6 34.9,78.3 35.9,78.3 35.9,75.4 37.3,73.3 36.8,78.8 35.9,80.4 34.3,79.9 32.7,81.0 21.1,71.2 20.2,71.4 20.0,70.4 17.6,68.8 16.4,65.1 17.3,63.0 17.3,52.6' })
        ])
      }),
      Object.freeze({
        id: 'ac_condenser_fan',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'condenser_fan',
        pinX: 39.8,
        pinY: 51.1,
        labelX: 52.2,
        labelY: 17.2,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '33.3,43.3 34.4,44.8 41.1,48.0 42.6,53.3 41.8,54.9 41.8,62.0 42.6,63.6 41.4,67.1 40.2,66.5 39.7,67.3 39.0,65.7 36.5,64.9 35.0,65.2 35.0,67.9 32.9,67.9 32.9,50.1 34.2,52.5 33.9,48.5 32.9,49.1' })
        ])
      }),
      Object.freeze({
        id: 'ac_receiver_drier',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'receiver_drier',
        pinX: 46.9,
        pinY: 74.7,
        labelX: 46.9,
        labelY: 91.1,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '46.6,57.1 49.3,60.6 49.3,65.3 50.9,65.1 50.9,69.0 49.3,70.4 49.3,76.5 46.4,79.1 44.8,75.9 44.8,71.2 44.8,63.0 44.2,63.0 43.6,74.3 43.6,61.9 46.0,60.1' })
        ])
      }),
      Object.freeze({
        id: 'ac_blower_motor',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_blower_motor',
        pinX: 71.2,
        pinY: 39.9,
        labelX: 90.2,
        labelY: 72.6,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '63.6,22.2 68.8,24.9 69.6,28.0 70.9,27.8 74.2,33.1 74.8,37.0 72.8,43.4 70.9,46.6 70.8,45.8 69.7,45.8 68.1,46.0 67.3,44.2 66.1,43.7 65.3,47.6 64.1,47.6 63.6,46.3' })
        ])
      }),
      Object.freeze({
        id: 'ac_evaporator',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_evaporator',
        pinX: 62.4,
        pinY: 39.6,
        labelX: 86.7,
        labelY: 82.6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '61.2,22.2 63.8,22.2 65.9,23.5 65.5,47.1 64.1,47.6 63.8,46.0 63.1,47.6 62.1,47.6 62.5,46.0 57.9,42.6 57.0,42.9 55.8,40.5 56.0,29.4 55.2,29.1 54.6,31.0 54.8,27.8' })
        ])
      }),
      Object.freeze({
        id: 'ac_lines',
        targetType: 'part',
        categoryId: 'air_conditioning',
        partId: 'ac_lines',
        pinX: 55.4,
        pinY: 60.3,
        labelX: 79,
        labelY: 91.1,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '58.7,50.3 63.9,50.3 58.0,56.1 54.1,66.1 49.3,70.4 49.2,74.6 48.6,74.6 48.6,59.8 49.3,60.6 49.5,65.6 52.2,64.3 56.6,52.9' })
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
        pinX: 11.4,
        pinY: 16.5,
        labelX: 11.2,
        labelY: 3.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '10.9,6.1 14.7,6.1 16.5,7.1 18.5,10.6 18.3,22.0 11.2,28.0 11.3,28.8 14.1,28.3 14.9,28.0 15.2,29.4 10.9,29.4 10.7,28.6 9.8,29.1 8.2,28.0 4.9,23.0 4.6,12.2 5.8,10.1' })
        ])
      }),
      Object.freeze({
        id: 'elec_battery_tray',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'battery_tray',
        pinX: 11.4,
        pinY: 35.6,
        labelX: 10.8,
        labelY: 46.8,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '11.6,28.7 14.9,28.7 17.6,31.3 18.2,31.1 18.8,33.2 17.9,35.8 11.5,40.9 9.8,43.0 6.8,38.8 4.8,37.4 4.6,34.3' })
        ])
      }),
      Object.freeze({
        id: 'elec_battery_cable',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'battery_cable',
        pinX: 27,
        pinY: 17.7,
        labelX: 26.5,
        labelY: 4,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '28.3,10.1 29.5,10.8 29.9,10.1 31.5,12.4 33.6,18.5 31.5,25.1 30.4,23.0 32.0,19.6 28.3,25.1 26.6,25.1 27.5,23.0 28.9,20.9 26.2,19.6 25.0,16.9 25.1,14.6 22.8,17.2 23.7,19.0 23.4,20.9 21.7,19.8 20.7,17.5 26.8,10.6' })
        ])
      }),
      Object.freeze({
        id: 'elec_alternator',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'alternator',
        pinX: 41.4,
        pinY: 17.7,
        labelX: 41.1,
        labelY: 4,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '39.3,9.3 43.9,9.3 44.9,10.1 46.0,13.2 46.6,13.0 46.7,19.0 43.3,23.8 39.9,28.0 39.1,25.1 38.2,25.1 36.5,22.0 36.8,15.1' })
        ])
      }),
      Object.freeze({
        id: 'elec_starter_motor',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'starter_motor',
        pinX: 55.1,
        pinY: 17.7,
        labelX: 54.8,
        labelY: 4,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '57.1,8.2 58.7,8.7 58.6,11.4 60.3,13.5 61.1,18.0 58.4,22.2 57.7,22.0 55.0,24.6 54.1,27.8 52.3,26.7 51.1,25.4 49.3,25.4 48.3,22.0 49.5,20.1 49.6,16.9 51.4,15.6 51.4,13.8 53.3,10.1' })
        ])
      }),
      Object.freeze({
        id: 'elec_ecu',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'engine_control_unit',
        pinX: 69,
        pinY: 17.7,
        labelX: 68.7,
        labelY: 4,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '69.1,9.8 70.2,10.1 70.5,11.4 74.9,15.6 75.5,18.0 75.1,22.2 73.1,21.7 71.8,23.3 71.7,25.4 70.2,25.1 69.1,25.7 67.8,24.9 63.0,19.6 63.8,14.8' })
        ])
      }),
      Object.freeze({
        id: 'elec_tcu',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'transmission_control_unit',
        pinX: 80.1,
        pinY: 17.6,
        labelX: 80.1,
        labelY: 4,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '80.9,11.8 83.4,14.7 83.4,20.5 80.1,25.0 79.4,23.9 76.9,22.1 77.5,19.7 76.9,16.0' })
        ])
      }),
      Object.freeze({
        id: 'elec_engine_harness',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'engine_wiring_harness',
        pinX: 91.4,
        pinY: 24.3,
        labelX: 90.1,
        labelY: 47.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '90.4,5.3 92.9,13.0 93.1,22.8 94.4,23.8 95.8,20.6 96.9,22.2 95.2,25.1 93.5,25.1 92.8,23.5 92.2,24.1 91.7,27.2 93.5,27.0 94.0,28.0 93.2,29.6 91.7,29.1 91.6,29.9 94.9,35.7 92.9,38.1 91.3,33.1 90.1,34.9 90.4,25.7 88.9,28.0 88.9,34.1 92.5,39.7 91.7,40.5 90.4,39.4 88.0,33.3 86.4,31.7 86.8,28.0 91.6,21.2 91.4,15.6 89.8,14.8 87.4,16.9 86.1,16.9 85.2,15.9 86.2,13.0 87.7,14.0 89.5,13.5 89.4,12.4 88.5,13.0 86.7,10.6 88.0,6.9 89.5,7.9' })
        ])
      }),
      Object.freeze({
        id: 'elec_ignition_coil_pack',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'ignition_coil_pack',
        pinX: 31,
        pinY: 48.8,
        labelX: 31.1,
        labelY: 34.3,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '42.1,38.9 44.2,41.0 44.9,45.0 47.3,41.0 46.1,44.4 46.1,48.4 47.3,48.1 47.3,51.6 46.0,52.6 44.6,56.6 42.4,56.9 28.3,70.4 26.6,70.4 25.1,68.0 24.3,62.2 24.9,61.1 26.6,61.1 26.2,66.1 26.8,68.0 28.3,68.3 32.3,64.3 32.1,63.2 31.5,64.0 31.4,63.2 29.2,63.8 29.3,60.8 31.5,61.1 33.0,63.2 35.0,61.6 35.0,60.1 32.4,61.1 32.3,58.7 32.7,47.4 32.3,45.8 31.5,46.6 30.8,45.5 29.5,47.1 29.9,55.0 28.9,58.2 27.7,57.4 27.5,47.1 26.2,45.5 25.1,45.5 24.3,47.1 24.1,57.4 22.9,58.2 22.3,47.1 20.7,45.0 21.6,39.9 25.3,39.2 26.6,41.3 26.8,40.2 28.7,39.2 30.8,39.2 31.8,41.3 33.9,39.2 35.6,39.2 36.6,40.2 36.2,42.3 36.9,42.6 37.4,40.2' })
        ])
      }),
      Object.freeze({
        id: 'elec_ignition_coil',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'ignition_coil',
        pinX: 50.8,
        pinY: 48.5,
        labelX: 49.9,
        labelY: 34.1,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '50.0,37.6 52.5,43.4 52.2,56.3 51.6,58.2 49.7,58.5 48.4,58.2 47.9,56.1 47.9,52.1 47.2,51.6 46.6,52.4 46.6,48.7 47.9,47.4 47.8,42.9 46.6,43.4 46.6,41.8 48.4,40.2 49.1,41.3' })
        ])
      }),
      Object.freeze({
        id: 'elec_spark_plug_wires',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'spark_plug_wires',
        pinX: 66,
        pinY: 48.8,
        labelX: 65.6,
        labelY: 34.1,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '69.3,38.5 70.8,38.5 71.6,41.4 73.4,41.7 74.1,42.7 73.7,45.9 72.5,44.8 70.4,50.1 68.9,45.6 66.8,43.3 63.7,43.3 61.9,46.7 62.2,49.9 64.1,52.2 68.9,52.2 69.3,54.4 68.9,55.2 67.4,54.6 67.1,58.1 65.2,56.5 64.0,58.6 62.8,57.0 61.5,58.1 58.8,51.2 58.3,44.3 58.8,45.9 60.6,41.9 63.5,39.6' })
        ])
      }),
      Object.freeze({
        id: 'elec_spark_plugs',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'spark_plugs',
        pinX: 79.2,
        pinY: 50.9,
        labelX: 79,
        labelY: 37.9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '76.9,43.3 77.9,53.6 77.8,56.7 76.9,58.6 76.3,57.8 75.1,52.0 76.1,50.1' }),
          Object.freeze({ points: '80.1,43.3 80.5,56.5 79.5,58.6 78.7,55.7 78.0,50.9 78.4,51.5 79.8,49.1 78.4,46.2' }),
          Object.freeze({ points: '82.2,43.8 83.6,51.2 82.4,58.6 81.6,57.8 81.2,53.3' })
        ])
      }),
      Object.freeze({
        id: 'elec_turn_signal_stalk',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'turn_signal_stalk_switch',
        pinX: 9.8,
        pinY: 78,
        labelX: 9.9,
        labelY: 94.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '4.8,70.0 5.1,71.0 8.2,73.1 10.6,76.9 11.5,76.1 14.7,76.3 15.9,78.2 15.0,83.2 14.7,85.3 11.8,84.8 10.1,80.0 9.1,78.7 8.2,79.0 3.9,73.4' })
        ])
      }),
      Object.freeze({
        id: 'elec_wiper_stalk',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'wiper_stalk_switch',
        pinX: 22.9,
        pinY: 77.8,
        labelX: 23,
        labelY: 94.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '29.2,70.8 30.1,73.7 28.1,76.3 24.0,79.5 22.9,84.8 21.0,85.6 20.5,84.8 19.3,85.3 18.9,84.3 19.0,82.7 18.2,82.1 18.6,77.4 19.9,76.3 23.8,76.3 26.5,72.6' })
        ])
      }),
      Object.freeze({
        id: 'elec_ignition_switch',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'ignition_switch',
        pinX: 35.4,
        pinY: 79.9,
        labelX: 36,
        labelY: 95.5,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '33.3,72.8 37.2,75.9 40.0,82.0 39.3,90.7 38.4,91.3 38.2,89.9 37.9,82.3 34.8,82.0 35.1,81.0 31.5,76.2 32.0,74.1' })
        ])
      }),
      Object.freeze({
        id: 'elec_wiper_motor',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'wiper_motor',
        pinX: 49.5,
        pinY: 76.1,
        labelX: 49.6,
        labelY: 63.6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '46.2,69.2 47.2,70.0 49.3,69.4 51.3,72.1 52.8,72.1 52.9,69.2 57.4,69.2 56.8,88.0 56.0,87.4 55.0,88.8 51.1,88.8 50.2,87.7 50.7,85.8 51.0,81.1 52.8,77.6 48.9,80.8 48.7,82.1 46.1,83.5 44.3,86.1 43.4,85.3 45.8,77.1 43.5,77.9 41.6,76.1 41.6,72.9' })
        ])
      }),
      Object.freeze({
        id: 'elec_washer_pump',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'washer_pump',
        pinX: 55.3,
        pinY: 80.7,
        labelX: 53.9,
        labelY: 95,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '52.1,76.2 59.4,76.2 58.5,84.9 57.4,86.2 54.8,89.2 52.1,88.4 52.1,79.4 52.8,78.6 52.7,77.8 52.1,78.0' })
        ])
      }),
      Object.freeze({
        id: 'elec_window_regulator',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'window_regulator',
        pinX: 66.6,
        pinY: 77,
        labelX: 67.2,
        labelY: 95,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '67.1,66.5 68.3,66.8 68.9,68.7 71.9,68.7 72.3,69.4 72.2,71.0 68.0,77.6 72.3,86.1 71.9,86.9 65.3,86.9 60.7,86.4 61.9,82.4 65.0,78.2 61.8,73.1 60.7,69.4 61.3,68.7 66.5,68.7' })
        ])
      }),
      Object.freeze({
        id: 'elec_window_switch',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'power_window_switch',
        pinX: 77.7,
        pinY: 77.9,
        labelX: 77.4,
        labelY: 65.5,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '77.5,72.2 80.2,75.9 80.7,78.8 80.8,82.0 78.4,85.2 76.3,82.8 75.1,79.1 75.1,75.9' })
        ])
      }),
      Object.freeze({
        id: 'elec_cabin_harness',
        targetType: 'part',
        categoryId: 'electrical_controls',
        partId: 'cabin_wiring_harness',
        pinX: 89.2,
        pinY: 76.9,
        labelX: 89.1,
        labelY: 95,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '87.3,68.8 88.0,69.3 88.0,71.4 91.6,71.2 91.9,70.1 94.1,69.0 95.2,70.1 94.3,72.2 95.3,73.0 96.1,76.7 93.4,83.6 91.9,82.0 92.9,79.6 91.0,80.7 89.8,82.8 90.3,85.2 89.2,87.3 88.5,85.2 88.9,80.7 87.9,81.0 86.2,83.6 84.2,80.7 85.2,79.1 88.9,79.1 89.1,77.8 87.4,75.9 86.8,76.2 87.6,74.9 88.2,75.9 90.3,75.9 91.1,78.6 94.4,77.2 93.5,75.4 91.6,75.9 91.7,73.3 90.0,72.8 87.9,73.3 84.6,77.2 83.9,76.7 83.0,74.9 86.7,72.8' })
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
        pinY: 28,
        labelX: 18,
        labelY: 7,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '10.6,11.6 11.2,11.6 11.3,12.4 10.3,16.9 11.2,15.9 12.2,16.4 11.8,22.0 14.6,25.1 18.6,26.7 20.2,23.0 21.3,22.5 22.3,23.8 20.8,26.7 21.0,28.0 25.0,28.8 28.7,28.6 34.1,25.9 31.0,41.3 27.5,42.6 24.0,42.6 20.5,41.5 13.7,37.3 9.1,32.8 7.4,28.6 7.1,18.0 8.2,14.8' })
        ])
      }),
      Object.freeze({
        id: 'body_bumper_valance',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'bumper_valance',
        pinX: 16,
        pinY: 48,
        labelX: 10,
        labelY: 56,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '10.0,36.0 10.7,36.2 10.9,39.4 11.5,39.9 10.1,42.9 13.5,46.3 23.7,52.6 26.0,52.4 29.9,50.3 29.8,53.2 26.3,55.3 23.1,55.6 19.9,54.8 18.9,53.4 13.4,50.5 9.7,46.6 8.6,46.3 7.4,43.7 7.6,39.2' })
        ])
      }),
      Object.freeze({
        id: 'body_front_grille',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'front_grille',
        pinX: 38.5,
        pinY: 55,
        labelX: 42,
        labelY: 67,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '32.6,47.9 34.2,48.1 36.0,50.5 37.8,51.1 38.2,52.4 40.0,52.6 40.6,53.7 42.9,55.0 44.2,55.0 45.1,56.1 44.9,60.1 42.9,63.0 37.1,60.1 33.0,56.3 32.0,53.4 32.0,48.9' })
        ])
      }),
      Object.freeze({
        id: 'body_front_half_cut',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'front_half_cut',
        pinX: 25,
        pinY: 76,
        labelX: 25,
        labelY: 95,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '17.4,57.7 19.0,57.9 18.6,62.7 21.9,69.0 21.9,71.4 22.9,72.8 22.8,74.6 23.8,75.4 30.5,75.9 32.0,74.3 32.7,70.1 33.5,69.6 36.3,70.1 38.5,67.7 39.6,67.5 40.3,65.6 41.4,65.9 41.2,81.7 42.4,82.5 42.4,84.1 39.6,87.0 38.7,87.6 38.4,86.5 35.9,85.4 34.4,86.0 33.0,83.9 32.0,83.6 26.9,87.6 26.3,92.3 24.7,93.1 22.5,92.6 12.6,86.0 10.9,83.6 10.4,75.1 10.0,72.5 8.9,71.4 9.5,65.1' })
        ])
      }),
      Object.freeze({
        id: 'body_hood',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'hood',
        pinX: 54,
        pinY: 20,
        labelX: 55,
        labelY: 4,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '51.5,6.9 52.1,6.9 53.6,9.5 56.4,11.6 64.0,15.3 69.6,16.4 69.8,18.0 68.6,20.9 66.7,21.4 57.6,32.3 52.4,32.0 51.5,33.6 50.0,33.6 49.7,31.0 46.4,29.4 42.6,25.9 42.1,27.5 41.5,27.2 39.9,19.3 42.9,14.8' })
        ])
      }),
      Object.freeze({
        id: 'body_core_support',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'radiator_core_support',
        pinX: 50,
        pinY: 45,
        labelX: 51,
        labelY: 64,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '41.8,31.2 42.6,31.2 44.9,35.4 53.7,41.5 60.4,43.7 59.7,45.0 60.1,52.1 58.0,52.9 55.7,52.1 55.5,56.9 54.8,58.7 53.0,59.0 44.6,52.6 42.4,48.9 42.3,42.3 40.9,41.0 40.2,38.1 41.1,32.0' })
        ])
      }),
      Object.freeze({
        id: 'body_wiper_arm',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'exterior_wiper_arm',
        pinX: 68,
        pinY: 48,
        labelX: 69,
        labelY: 33,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '73.7,39.4 74.3,39.7 74.1,40.5 70.1,44.7 69.5,47.1 63.8,54.8 63.1,56.9 62.4,56.9 62.2,55.0 63.5,52.6 65.9,50.3 65.6,48.7 66.1,47.9 69.8,42.9' })
        ])
      }),
      Object.freeze({
        id: 'body_fender',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'fender',
        pinX: 84,
        pinY: 22,
        labelX: 84,
        labelY: 6,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '90.6,9.8 91.7,9.8 92.3,10.6 92.9,15.6 92.6,34.1 90.3,36.5 89.4,36.2 90.2,33.6 89.7,28.0 88.5,25.7 86.5,25.1 83.3,27.5 81.4,31.7 79.9,32.5 79.5,34.7 76.3,35.7 75.6,32.5 77.1,26.5 74.1,26.2 74.0,25.7 79.6,19.0 88.1,11.9 89.1,10.1' })
        ])
      }),
      Object.freeze({
        id: 'body_mud_flaps',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'mud_flaps',
        pinX: 90,
        pinY: 44,
        labelX: 90,
        labelY: 57,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '90.6,38.4 91.7,38.6 92.0,39.9 92.0,47.6 91.4,50.3 89.1,49.2 87.9,47.4 87.9,42.6 88.5,42.3 89.9,43.1' })
        ])
      }),
      Object.freeze({
        id: 'body_door_handle',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'door_handle_lock',
        pinX: 88,
        pinY: 64,
        labelX: 91,
        labelY: 72,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '87.8,61.4 88.2,61.9 89.4,61.6 89.6,63.5 87.2,65.9 85.9,65.6 86.2,63.5 85.6,62.4 85.9,61.9 87.1,62.2' })
        ])
      }),
      Object.freeze({
        id: 'body_door_shell',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'door_shell',
        pinX: 76,
        pinY: 71,
        labelX: 90,
        labelY: 81,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '81.4,46.0 82.3,46.6 83.5,60.3 84.4,63.2 83.8,78.0 82.9,79.6 69.2,90.2 68.2,82.8 68.3,74.1 69.0,69.3 74.3,52.6 75.7,50.5' })
        ])
      }),
      Object.freeze({
        id: 'body_door_hinge',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'door_hinge',
        pinX: 65.5,
        pinY: 87,
        labelX: 56,
        labelY: 90,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '65.8,84.4 67.4,85.2 67.3,87.3 66.7,87.6 66.7,89.7 64.1,88.9 64.1,86.0' })
        ])
      }),
      Object.freeze({
        id: 'body_door_moldings',
        targetType: 'part',
        categoryId: 'body_exterior',
        partId: 'door_moldings',
        pinX: 81,
        pinY: 86.5,
        labelX: 82,
        labelY: 96,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '88.8,78.8 89.3,79.1 89.1,81.0 73.1,93.7 73.1,91.5' })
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
        pinX: 19.3,
        pinY: 70,
        labelX: 19.3,
        labelY: 49.7,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '28.1,57.8 29.3,58.1 29.5,60.2 31.8,60.7 32.7,65.2 34.4,63.6 34.4,77.4 29.8,76.9 29.6,72.6 28.7,74.5 28.9,78.4 27.7,80.0 25.9,79.5 22.9,82.4 18.3,82.4 7.3,80.0 6.5,77.4 9.7,70.8 9.7,67.3 10.3,66.5 12.4,66.8 14.0,65.5 15.2,62.6 16.7,61.5 18.6,63.1 22.9,60.7 25.6,60.4' })
        ])
      }),
      Object.freeze({
        id: 'lm_dome_light',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'interior_dome_light',
        pinX: 55,
        pinY: 18,
        labelX: 56,
        labelY: 4.3,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '57.1,11.2 60.0,13.4 62.1,17.6 59.7,21.3 52.9,27.1 50.5,25.8 47.8,21.0 50.1,17.1' })
        ])
      }),
      Object.freeze({
        id: 'lm_side_mirror',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'side_mirror',
        pinX: 64.4,
        pinY: 45.5,
        labelX: 69.1,
        labelY: 62.7,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '59.3,35.3 60.3,41.1 63.6,38.0 69.3,40.1 70.6,42.2 71.4,46.2 70.9,49.1 69.4,51.2 66.4,51.7 59.9,52.0 56.0,55.7 54.8,54.1 54.7,50.7' })
        ])
      }),
      Object.freeze({
        id: 'lm_turn_signal',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'turn_signal_light',
        pinX: 36.4,
        pinY: 71.2,
        labelX: 36.8,
        labelY: 88.9,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '30.5,62.7 32.7,62.7 32.7,65.3 34.5,63.5 42.7,64.8 43.6,68.3 40.6,75.9 36.3,77.8 29.8,76.7 29.3,63.8' })
        ])
      }),
      Object.freeze({
        id: 'lm_side_marker',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'fender_side_marker',
        pinX: 50.9,
        pinY: 64.9,
        labelX: 51,
        labelY: 80.7,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '52.5,60.1 54.2,61.4 54.2,65.6 50.9,68.3 48.7,68.8 46.6,65.6 46.6,63.5 48.2,61.9' })
        ])
      }),
      Object.freeze({
        id: 'lm_rearview_mirror',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'rearview_mirror',
        pinX: 39.9,
        pinY: 30.8,
        labelX: 30,
        labelY: 17.2,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '43.2,20.8 45.1,21.3 46.7,24.2 46.1,25.8 45.1,25.8 44.5,27.9 48.1,29.8 49.6,35.1 49.3,37.2 47.8,39.0 43.2,37.4 41.8,38.0 40.9,36.4 36.6,34.3 35.6,32.4 35.9,28.4 37.1,26.3 42.6,27.4' })
        ])
      }),
      Object.freeze({
        id: 'lm_taillight',
        targetType: 'part',
        categoryId: 'lights_mirrors',
        partId: 'taillight',
        pinX: 88.1,
        pinY: 41.5,
        labelX: 88,
        labelY: 61,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '87.4,28.6 92.5,28.8 94.4,36.5 94.4,50.0 92.6,51.9 89.8,52.4 88.2,52.9 82.1,51.9 81.0,50.3 84.0,34.4' })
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
        pinX: 16.5,
        pinY: 30,
        labelX: 7,
        labelY: 14,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '12.6,34.5 13.2,30.5 14.5,27.0 16.5,24.8 18.8,24.0 21.0,24.4 22.4,26.2 22.8,29.5 21.8,34.5 18.5,36.8 14.5,37.8 12.8,36.8' })
        ])
      }),
      Object.freeze({
        id: 'int_steering_wheel',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'steering_wheel',
        pinX: 21.8,
        pinY: 48,
        labelX: 8,
        labelY: 55,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '21.5,29.8 24.2,30.8 26.2,34.0 27.0,38.8 26.4,44.2 24.2,48.2 21.5,50.5 18.8,48.5 17.2,45.0 16.6,40.0 17.2,34.8 19.0,31.0' })
        ])
      }),
      Object.freeze({
        id: 'int_steering_wheel_airbag',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'steering_wheel_airbag',
        pinX: 21.8,
        pinY: 39,
        labelX: 7,
        labelY: 38,
        hitLayer: 5,
        hitZones: Object.freeze([
          Object.freeze({ points: '19.4,36.2 21.5,35.6 23.5,36.2 24.2,38.5 23.4,42.5 21.5,45.2 19.6,42.5 18.8,38.5' })
        ])
      }),
      Object.freeze({
        id: 'int_dashboard',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'complete_dashboard',
        pinX: 23,
        pinY: 17,
        labelX: 22,
        labelY: 5,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '34.2,12.2 37.2,12.2 40.0,14.8 41.8,15.3 43.9,20.1 44.8,30.2 43.3,30.4 35.6,36.2 32.9,42.6 32.0,42.3 27.2,45.0 25.0,49.5 23.7,50.5 21.0,50.3 18.3,46.6 7.4,52.9 6.1,52.4 5.7,34.4 6.7,30.4 5.1,28.0 5.5,26.5 12.4,20.4 19.6,16.1 25.9,13.8' })
        ])
      }),
      Object.freeze({
        id: 'int_infotainment_radio',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'infotainment_radio',
        pinX: 28.5,
        pinY: 33,
        labelX: 48,
        labelY: 25,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '25.8,29.2 32.0,26.4 33.0,39.8 27.0,43.8' })
        ])
      }),
      Object.freeze({
        id: 'int_dashboard_airbag',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'dashboard_airbag',
        pinX: 37.5,
        pinY: 21,
        labelX: 41,
        labelY: 7,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '33.1,20.0 36.5,17.8 39.2,17.1 40.3,17.5 40.9,20.2 40.6,21.8 38.2,23.5 35.6,24.9 34.5,24.3 33.3,21.2' })
        ])
      }),
      Object.freeze({
        id: 'int_glove_box',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'glove_box',
        pinX: 41,
        pinY: 41,
        labelX: 47,
        labelY: 52,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '33.1,40.5 36.8,37.8 42.2,34.2 46.8,31.2 47.2,32.5 46.4,36.5 44.6,41.5 42.0,45.2 35.2,49.4 34.0,48.8 33.0,45.5 32.5,42.0' })
        ])
      }),
      Object.freeze({
        id: 'int_carpet',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'carpet_floor_mat',
        pinX: 25,
        pinY: 62,
        labelX: 43,
        labelY: 69,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '31.8,48.4 32.7,48.7 34.4,54.0 43.8,60.1 44.2,61.9 33.3,67.7 30.5,66.9 28.4,68.3 26.8,71.2 17.4,76.2 16.4,75.9 13.7,73.0 11.9,73.3 8.2,69.6 7.3,67.7 6.0,60.3 7.7,57.4 15.3,53.7 18.5,54.8 20.4,54.5' })
        ])
      }),
      Object.freeze({
        id: 'int_rubber_mats',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'rubber_floor_mats',
        pinX: 25,
        pinY: 84,
        labelX: 11,
        labelY: 86,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '20.2,78.0 21.4,78.0 22.8,79.6 25.7,78.8 33.3,86.2 33.5,87.8 23.7,93.9 22.2,93.9 16.5,88.1 16.1,86.5 16.8,84.7 14.7,82.0 15.2,81.0' }),
          Object.freeze({ points: '32.7,72.0 34.2,72.2 36.6,74.3 39.9,74.3 45.2,79.1 45.4,81.0 37.2,86.0 35.7,86.0 26.6,76.5 26.9,75.1' })
        ])
      }),
      Object.freeze({
        id: 'int_headliner',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'headliner',
        pinX: 74,
        pinY: 15,
        labelX: 72,
        labelY: 4,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '76.5,5.3 82.7,7.4 89.9,12.4 91.4,14.8 90.8,19.6 88.1,18.8 85.6,19.8 80.7,23.0 80.5,24.6 79.2,25.9 77.8,25.1 75.9,27.0 73.4,27.0 73.1,26.2 73.1,27.0 72.3,27.0 72.5,30.4 70.2,33.6 70.4,29.1 71.9,28.0 73.7,23.8 84.5,15.9 87.9,14.3 90.5,14.3 89.9,13.0 86.6,10.3 84.1,8.7 82.6,9.5 81.7,8.7 82.1,7.7 78.4,6.1 74.3,6.3 66.7,10.3 68.8,10.8 76.8,16.1 78.6,18.0 77.7,19.3 76.3,20.1 74.9,19.6 71.1,16.4 64.9,13.0 65.2,11.6 64.6,11.4 56.8,17.5 60.7,20.6 60.6,22.0 60.3,20.6 57.3,18.3 56.4,18.5 56.2,20.1 55.4,20.9 56.2,22.0 53.7,22.0 53.6,21.2 57.3,16.4 62.9,11.9 70.5,7.4' })
        ])
      }),
      Object.freeze({
        id: 'int_sun_visors',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'sun_visors',
        pinX: 60,
        pinY: 33,
        labelX: 52,
        labelY: 44,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '61.9,29.9 63.8,30.7 67.4,33.6 68.2,32.5 68.9,33.3 68.3,34.7 68.6,36.5 67.3,39.9 66.2,39.9 60.6,36.0' }),
          Object.freeze({ points: '54.3,23.5 55.1,23.8 55.7,25.7 60.0,28.3 57.7,34.1 52.1,30.2 52.2,27.5 53.0,25.7 54.0,25.1' })
        ])
      }),
      Object.freeze({
        id: 'int_parcel_shelf',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'rear_parcel_shelf',
        pinX: 85,
        pinY: 36,
        labelX: 80,
        labelY: 49,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '79.0,28.0 81.8,28.3 86.8,30.7 88.5,30.4 90.8,31.7 91.2,33.3 94.3,35.7 96.1,38.1 96.1,39.4 94.3,41.8 94.0,43.7 92.9,43.4 92.6,44.7 91.5,44.7 74.0,33.9 73.8,32.5 74.6,31.2' })
        ])
      }),
      Object.freeze({
        id: 'int_seat_set',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'seat_set',
        pinX: 62,
        pinY: 68,
        labelX: 54,
        labelY: 94,
        hitLayer: 2,
        hitZones: Object.freeze([
          Object.freeze({ points: '65.8,43.4 67.6,43.9 69.2,45.5 69.8,52.4 71.1,55.3 69.3,72.8 69.5,77.8 68.3,82.3 60.1,89.7 59.4,89.7 58.8,88.9 59.4,86.5 58.6,83.6 56.0,81.5 53.4,83.6 52.1,83.1 52.2,81.2 53.7,80.2 52.8,78.0 52.7,75.1 54.0,72.0 55.1,71.2 57.4,70.9 58.2,68.8 58.9,69.3 59.4,71.4 59.8,71.2 59.2,68.0 59.5,63.0 62.8,51.9 64.6,49.7 64.6,46.0' })
        ])
      }),
      Object.freeze({
        id: 'int_center_console',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'center_console',
        pinX: 76,
        pinY: 79,
        labelX: 77,
        labelY: 57,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '81.1,65.9 83.6,66.9 84.8,68.8 84.8,74.3 83.5,83.1 81.5,84.9 78.3,86.2 72.2,92.6 70.2,93.7 67.0,90.7 67.9,84.9 75.3,77.0 76.2,73.8 76.2,70.9 78.4,68.0' })
        ])
      }),
      Object.freeze({
        id: 'int_seat_belt',
        targetType: 'part',
        categoryId: 'interior_cabin',
        partId: 'seat_belt',
        pinX: 91,
        pinY: 72,
        labelX: 90,
        labelY: 95,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '91.8,51.1 92.6,51.1 93.0,53.2 92.6,55.0 92.6,78.6 93.9,79.6 94.0,83.3 92.4,86.5 91.1,86.5 90.6,84.7 90.0,84.9 91.5,88.6 91.7,91.8 90.9,92.1 88.5,83.6 87.4,83.6 87.2,80.2 88.1,77.0 91.1,52.6' })
        ])
      })
    ])
  }),

  fuel_filters: Object.freeze({
    id: 'fuel_filters',
    level: 2,
    categoryId: 'fuel_filters',
    imageUrl: '/diagrams/fuel.jpg',
    pins: Object.freeze([
      Object.freeze({
        id: 'fuel_tank',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_tank',
        pinX: 12.6,
        pinY: 46,
        labelX: 12.7,
        labelY: 24.9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '25.1,29.0 26.5,33.7 23.7,36.9 22.0,42.5 23.5,46.4 25.1,48.0 22.0,56.0 23.8,59.1 24.0,64.2 27.4,68.7 23.8,68.7 22.8,67.6 21.7,65.5 21.3,60.2 19.5,58.1 18.3,59.1 18.5,60.2 17.1,60.2 13.8,62.8 11.8,65.7 8.6,66.8 4.3,61.2 1.5,60.2 0.6,55.4 1.5,49.3 3.9,46.7 4.3,44.3 5.8,45.1 9.4,41.1 10.7,40.9 11.3,38.2 12.4,39.0 15.8,36.9 18.5,38.5 19.2,40.3 20.7,38.2 22.2,31.9 22.8,30.8 23.8,31.6' })
        ])
      }),
      Object.freeze({
        id: 'fuel_pump',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_pump',
        pinX: 36.9,
        pinY: 36.6,
        labelX: 36.9,
        labelY: 24.9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '42.8,29.4 44.4,32.5 42.0,35.2 41.6,34.4 39.7,35.2 40.8,39.2 39.4,42.9 39.7,60.6 38.8,63.2 36.7,63.2 36.2,64.8 33.9,67.2 30.1,63.2 28.3,60.8 31.0,57.9 33.4,60.3 34.0,60.1 33.6,47.9 34.4,47.4 34.4,43.1 33.0,37.6 36.8,33.6 37.4,34.1 40.4,32.8' })
        ])
      }),
      Object.freeze({
        id: 'fuel_level_sender',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_level_sender',
        pinX: 57.7,
        pinY: 33.9,
        labelX: 57.7,
        labelY: 24.9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '57.7,31.5 58.8,31.5 61.0,34.9 58.6,41.8 60.4,47.9 58.6,52.1 58.6,58.7 58.6,52.6 57.4,52.6 53.1,63.8 51.0,66.1 47.6,62.7 47.2,60.6 47.9,58.7 49.4,57.9 53.1,61.6 56.7,52.9 55.7,49.5 56.1,40.7 53.6,35.2 55.2,32.8' })
        ])
      }),
      Object.freeze({
        id: 'fuel_rail',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_rail',
        pinX: 81.2,
        pinY: 35.6,
        labelX: 81,
        labelY: 24.9,
        hitLayer: 3,
        hitZones: Object.freeze([
          Object.freeze({ points: '80.4,34.4 82.4,36.0 82.8,38.9 85.2,38.6 85.2,41.3 83.3,44.7 83.9,47.4 85.3,47.9 86.4,50.0 86.4,57.1 84.4,50.0 83.4,48.9 83.6,47.4 82.7,46.8 81.9,49.2 82.7,51.1 82.1,52.1 80.9,51.9 80.7,53.2 82.2,54.5 83.6,53.7 84.3,55.3 84.2,59.3 81.5,59.3 80.4,57.1 80.4,54.5 79.2,53.7 79.2,51.6 77.8,53.4 78.2,54.8 78.6,54.0 78.6,57.1 78.5,56.3 77.3,56.6 77.0,57.9 77.9,59.3 79.4,59.0 75.4,59.0 75.1,56.6 74.0,55.8 73.6,59.3 72.4,59.3 72.8,58.2 71.7,55.6 69.9,57.4 70.5,59.3 65.1,59.3 65.3,57.1 68.5,54.2 68.8,52.4 68.1,51.1 67.2,51.1 63.6,55.0 63.6,50.5 70.6,43.1 71.7,43.1 75.7,46.8 77.2,45.0 78.5,38.6 79.4,38.6' })
        ])
      }),
      Object.freeze({
        id: 'fuel_injectors',
        targetType: 'part',
        categoryId: 'fuel_filters',
        partId: 'fuel_injectors',
        pinX: 86.8,
        pinY: 52.6,
        labelX: 93,
        labelY: 52.4,
        hitLayer: 4,
        hitZones: Object.freeze([
          Object.freeze({ points: '71.3,61.0 72.0,62.8 73.4,63.9 74.7,63.4 75.6,64.7 75.0,67.3 76.3,72.9 75.4,74.2 73.2,70.2 71.1,63.4' }),
          Object.freeze({ points: '75.1,56.2 75.9,56.2 76.5,58.1 76.9,56.2 78.9,56.2 78.7,57.0 78.6,56.2 77.2,56.7 76.9,57.8 77.8,59.1 79.3,58.9 80.4,60.2 79.5,63.1 80.8,68.4 80.1,69.7 79.5,68.9 78.7,69.4 76.0,59.1 75.1,58.6' }),
          Object.freeze({ points: '79.6,52.2 80.7,52.2 82.1,54.6 83.5,53.8 83.9,54.4 83.8,58.3 84.4,59.9 85.4,60.2 84.7,60.4 85.0,62.3 85.4,63.4 84.4,64.9 83.0,63.4 81.3,57.5 80.4,57.0' }),
          Object.freeze({ points: '84.1,47.8 86.2,49.9 87.6,49.6 88.4,50.9 87.8,53.8 89.0,58.6 89.1,60.2 87.9,60.4 86.2,56.7' })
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
