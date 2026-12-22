import {
  CATALOG_CATEGORIES,
  POSITION_TYPES,
  formatPartWithPosition
} from '../../shared/lib/product-categories.js';

export const QUICK_IMPORT_TYPES = Object.freeze({
  FRONT_HALF: 'front_half',
  REAR_HALF: 'rear_half',
  FULL_CAR: 'full_car'
});

// Parts that belong physically to the rear half of the vehicle
const REAR_ONLY_PART_IDS = new Set([
  'driveshaft',
  'complete_differential',
  'differential_crown_pinion',
  'muffler',
  'rear_half_cut',
  'trunk_lid',
  'trunk_hinge',
  'trunk_latch',
  'taillight',
  'third_brake_light',
  'seat_set',
  'headliner',
  'rear_parcel_shelf',
  'fuel_tank',
  'fuel_pump',
  'fuel_level_sender'
]);

// 4-corner parts that sellers commonly price/sell individually per corner (Right & Left)
const SPLIT_CORNER_PART_IDS = new Set([
  'abs_wheel_speed_sensor',
  'door_shell',
  'door_handle_lock',
  'door_hinge',
  'door_quarter_glass',
  'fender',
  'side_skirt',
  'window_regulator',
  'power_window_switch',
  'door_lock_actuator',
  'door_trim_panels'
]);

// Left/Right parts that sellers commonly price/sell individually (Right & Left)
const SPLIT_SIDE_PART_IDS = new Set([
  'complete_strut_assembly',
  'complete_knuckle_strut_assembly',
  'hood_hinge',
  'trunk_hinge',
  'headlight',
  'fog_light',
  'taillight',
  'turn_signal_light',
  'fender_side_marker',
  'side_mirror',
  'seat_belt',
  'seat_curtain_airbags',
  'sun_visors'
]);

function resolvePresetPositionsForPart(part, importType) {
  const posType = part.position_type || POSITION_TYPES.NONE;
  const isRearOnly = REAR_ONLY_PART_IDS.has(part.id);

  if (posType === POSITION_TYPES.FOUR_CORNERS) {
    const splitCorners = SPLIT_CORNER_PART_IDS.has(part.id);
    if (importType === QUICK_IMPORT_TYPES.FRONT_HALF) {
      return splitCorners ? ['front_right', 'front_left'] : ['front_set'];
    }
    if (importType === QUICK_IMPORT_TYPES.REAR_HALF) {
      return splitCorners ? ['rear_right', 'rear_left'] : ['rear_set'];
    }
    return splitCorners
      ? ['front_right', 'front_left', 'rear_right', 'rear_left']
      : ['front_set', 'rear_set'];
  }

  if (posType === POSITION_TYPES.FRONT_REAR) {
    if (importType === QUICK_IMPORT_TYPES.FRONT_HALF) return ['front'];
    if (importType === QUICK_IMPORT_TYPES.REAR_HALF) return ['rear'];
    return ['front', 'rear'];
  }

  if (posType === POSITION_TYPES.LEFT_RIGHT) {
    const included =
      importType === QUICK_IMPORT_TYPES.FULL_CAR ||
      (importType === QUICK_IMPORT_TYPES.REAR_HALF ? isRearOnly : !isRearOnly);
    if (!included) return [];
    return SPLIT_SIDE_PART_IDS.has(part.id) ? ['right', 'left'] : ['pair'];
  }

  // Non-directional parts (position_type === 'none')
  if (importType === QUICK_IMPORT_TYPES.FULL_CAR) {
    return [''];
  }
  if (importType === QUICK_IMPORT_TYPES.REAR_HALF) {
    return isRearOnly ? [''] : [];
  }
  return isRearOnly ? [] : [''];
}

/**
 * Builds the complete canonical parts list for Front Half, Rear Half, or Full Car
 * quick-import generation, preserving main category order and valid positions.
 *
 * @param {'front_half' | 'rear_half' | 'full_car'} importType
 * @returns {Array<{
 *   partId: string,
 *   partName: string,
 *   partNameEn: string,
 *   categoryId: string,
 *   category: string,
 *   categoryEn: string,
 *   subcategory: string,
 *   subcategoryEn: string,
 *   position: string
 * }>}
 */
export function buildQuickImportPresetParts(importType) {
  const normalizedType = Object.values(QUICK_IMPORT_TYPES).includes(importType)
    ? importType
    : QUICK_IMPORT_TYPES.FULL_CAR;

  const result = [];

  for (const category of CATALOG_CATEGORIES) {
    for (const part of category.parts) {
      const positions = resolvePresetPositionsForPart(part, normalizedType);
      for (const position of positions) {
        const partName = position
          ? formatPartWithPosition(part.name_ar, position, 'ar')
          : part.name_ar;
        const partNameEn = position
          ? formatPartWithPosition(part.name_ar, position, 'en')
          : part.name_en;

        result.push({
          partId: part.id,
          partName,
          partNameEn,
          categoryId: category.id,
          category: category.name_ar,
          categoryEn: category.name_en,
          subcategory: part.name_ar,
          subcategoryEn: part.name_en,
          position
        });
      }
    }
  }

  return result;
}
