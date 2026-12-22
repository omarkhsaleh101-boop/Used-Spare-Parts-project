/**
 * Single-Source-of-Truth Live Availability, Smart Set Matching & URL Sync
 * for the Built-In Interactive Visual Car Explorer ("استكشف السيارة تفاعلياً").
 *
 * Strictly binds to /product-categories.js (Main Category > Sub-part + position_type),
 * SHOW_CONSUMABLES flag, active vehicle filter, and live marketplace listings.
 */
import {
  CATALOG_CATEGORIES,
  CATALOG_PARTS,
  POSITION_TYPES,
  SHOW_CONSUMABLES,
  formatPartWithPosition,
  getCategoryRecord,
  getPartRecord,
  getPositionLabel,
  getPositionOptions,
  normalizePositionValue,
  resolveLegacyCategoryAndPart
} from '../../shared/lib/product-categories.js';
import {
  clearLastVehicle,
  filterParts,
  loadLastVehicle,
  sanitizeQueryInput,
  saveLastVehicle
} from '../listings/parts-search.js';
import { prioritizeListingsWithUploadedPhotos } from '../../shared/ui/part-placeholders.js';
import { loadSavedCarForLoggedInUser } from './saved-car.js';
import {
  getMakeBySlug,
  getModelsForMake,
  resolveCanonicalMake,
  resolveCanonicalModel
} from '../listings/vehicle-catalog.js';
import {
  FULL_CAR_DIAGRAM_ID,
  VISUAL_DIAGRAMS,
  getBuiltInDiagram,
  getBuiltInDiagramIds,
  getUnpinnedCategoryParts,
  hasBuiltInCategoryDiagram,
  validateBuiltInDiagramsAgainstCatalog
} from '../../data/visualDiagrams.js';
import {
  formatEngineCCLabel,
  normalizeEngineCC
} from '../../data/engineDisplacements.js';

export const CATEGORY_ICONS = Object.freeze({
  engine_transmission_drivetrain: 'settings',
  suspension_steering: 'tire_repair',
  brakes: 'album',
  cooling_system: 'water_drop',
  air_conditioning: 'ac_unit',
  electrical_controls: 'bolt',
  body_exterior: 'directions_car',
  lights_mirrors: 'highlight',
  interior_cabin: 'airline_seat_recline_normal',
  fuel_filters: 'local_gas_station'
});

export function isPartVisibleInFinder(partRecord, { includeConsumables = SHOW_CONSUMABLES } = {}) {
  if (!partRecord) return false;
  if (!includeConsumables && Boolean(partRecord.is_consumable)) return false;
  return true;
}

export function getVisibleCategories({ includeConsumables = SHOW_CONSUMABLES } = {}) {
  return CATALOG_CATEGORIES.map((cat) => ({
    ...cat,
    icon: CATEGORY_ICONS[cat.id] || 'category',
    parts: (cat.parts || []).filter((p) => isPartVisibleInFinder(p, { includeConsumables }))
  }));
}

export function getVisibleCategoryParts(categoryId, { includeConsumables = SHOW_CONSUMABLES } = {}) {
  const cat = getCategoryRecord(categoryId);
  if (!cat) return [];
  return (cat.parts || []).filter((p) => isPartVisibleInFinder(p, { includeConsumables }));
}

// === Vehicle Fitment & Live Listing Availability ===

export function normalizeVehicleFilter(vehicle = {}) {
  const rawMake = sanitizeQueryInput(vehicle?.make || '', 60);
  const rawModel = sanitizeQueryInput(vehicle?.model || '', 60);
  const rawYear = sanitizeQueryInput(vehicle?.year || '', 20);
  const rawEngineCC = vehicle?.engineCC ?? vehicle?.engine_cc ?? '';

  const cleanMake = rawMake && rawMake.toLowerCase() !== 'all' ? rawMake : '';
  const cleanModel = rawModel && rawModel.toLowerCase() !== 'all' ? rawModel : '';
  const cleanYear = rawYear && rawYear.toLowerCase() !== 'all' ? rawYear : '';
  const normCC = normalizeEngineCC(rawEngineCC);
  const cleanEngineCC = normCC && normCC !== 'all' ? normCC : '';

  const makeRec = cleanMake ? (getMakeBySlug(cleanMake) || resolveCanonicalMake(cleanMake)) : null;
  const makeSlug = makeRec ? makeRec.slug : cleanMake;

  let modelSlug = cleanModel;
  if (makeSlug && cleanModel) {
    const models = getModelsForMake(makeSlug);
    const exact = models.find((m) => m.slug === cleanModel);
    if (exact) {
      modelSlug = exact.slug;
    } else {
      const resolved = resolveCanonicalModel(makeSlug, cleanModel);
      if (resolved?.model?.slug) {
        modelSlug = resolved.model.slug;
      }
    }
  }

  return { make: makeSlug, model: modelSlug, year: cleanYear, engineCC: cleanEngineCC };
}

export function hasActiveVehicleFilter(vehicle = {}) {
  const norm = normalizeVehicleFilter(vehicle);
  return Boolean(norm.make || norm.model || norm.year || norm.engineCC);
}

export function formatVehicleFilterLabel(vehicle = {}, lang = 'ar') {
  const norm = normalizeVehicleFilter(vehicle);
  if (!norm.make && !norm.model && !norm.year && !norm.engineCC) return '';

  const makeRec = norm.make ? (getMakeBySlug(norm.make) || resolveCanonicalMake(norm.make)) : null;
  const makeLabel = makeRec
    ? (lang === 'en' ? (makeRec.en || makeRec.slug) : (makeRec.ar || makeRec.en))
    : norm.make;

  let modelLabel = norm.model;
  if (makeRec && norm.model) {
    const models = getModelsForMake(makeRec.slug);
    const modelRec = models.find((m) => m.slug === norm.model)
      || resolveCanonicalModel(makeRec.slug, norm.model)?.model
      || null;
    if (modelRec) {
      modelLabel = lang === 'en' ? (modelRec.en || modelRec.slug) : (modelRec.ar || modelRec.en);
    }
  }

  const base = [makeLabel, modelLabel, norm.year].filter(Boolean).join(' ').trim();
  const ccLabel = norm.engineCC ? formatEngineCCLabel(norm.engineCC, lang) : '';
  if (base && ccLabel) return `${base} • ${ccLabel}`;
  return base || ccLabel;
}

/**
 * Computes real-time availability counts per category_id and per part_id
 * strictly from live approved listings, filtered by active vehicle & engine CC when set.
 */
export function computeVisualFinderAvailability(
  listings = [],
  vehicleFilter = {},
  { includeConsumables = SHOW_CONSUMABLES } = {}
) {
  const normVehicle = normalizeVehicleFilter(vehicleFilter);
  const baseListings = Array.isArray(listings) ? listings : [];

  const vehicleMatched = hasActiveVehicleFilter(normVehicle)
    ? filterParts(baseListings, {
      make: normVehicle.make,
      model: normVehicle.model,
      year: normVehicle.year,
      engineCC: normVehicle.engineCC
    })
    : baseListings.filter((item) => item && item.isAvailable !== false && item.status !== 'rejected');

  const categoryCounts = {};
  const partCounts = {};

  for (const cat of CATALOG_CATEGORIES) {
    categoryCounts[cat.id] = 0;
  }
  for (const part of CATALOG_PARTS) {
    partCounts[part.id] = 0;
  }

  let totalMatchingListings = 0;

  for (const item of vehicleMatched) {
    if (!item) continue;
    const resolved = resolveLegacyCategoryAndPart(item.category, item.subcategory, item.position);
    const catRec = resolved.category ? getCategoryRecord(resolved.category) : null;
    const partRec = resolved.subcategory
      ? getPartRecord(resolved.subcategory, catRec?.id || resolved.category)
      : null;

    if (partRec && !isPartVisibleInFinder(partRec, { includeConsumables })) {
      continue;
    }

    if (catRec) {
      categoryCounts[catRec.id] = (categoryCounts[catRec.id] || 0) + 1;
      totalMatchingListings += 1;
    }
    if (partRec) {
      partCounts[partRec.id] = (partCounts[partRec.id] || 0) + 1;
    }
  }

  return {
    totalMatchingListings,
    categoryCounts,
    partCounts
  };
}

/**
 * Level 3 Live Preview Query:
 * Fetches matching live listings for a selected part (+ optional position & active vehicle),
 * keeping exact position matches strictly above compatible set matches.
 */
export function getMatchingListingsForPart(
  listings = [],
  {
    categoryId = '',
    partId = '',
    position = '',
    make = '',
    model = '',
    year = '',
    engineCC = '',
    engine_cc = '',
    limit = 6
  } = {}
) {
  const partRec = getPartRecord(partId, categoryId);
  const catRec = getCategoryRecord(categoryId || partRec?.category_id);
  if (!partRec || !catRec) {
    return {
      totalCount: 0,
      exactCount: 0,
      compatibleSetCount: 0,
      items: []
    };
  }

  const normVehicle = normalizeVehicleFilter({ make, model, year, engineCC: engineCC || engine_cc });
  const normalizedPos = partRec.position_type !== POSITION_TYPES.NONE && position
    ? (normalizePositionValue(position, partRec.position_type) || '')
    : '';

  const matchedRaw = filterParts(Array.isArray(listings) ? listings : [], {
    make: normVehicle.make,
    model: normVehicle.model,
    year: normVehicle.year,
    engineCC: normVehicle.engineCC,
    category: catRec.name_ar,
    part: partRec.name_ar,
    position: normalizedPos
  });

  const exactMatches = matchedRaw.filter((item) => !item._isCompatibleSetMatch);
  const compatibleSetMatches = matchedRaw.filter((item) => Boolean(item._isCompatibleSetMatch));
  const ordered = [
    ...prioritizeListingsWithUploadedPhotos(exactMatches),
    ...prioritizeListingsWithUploadedPhotos(compatibleSetMatches)
  ];

  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 6));
  return {
    totalCount: ordered.length,
    exactCount: exactMatches.length,
    compatibleSetCount: compatibleSetMatches.length,
    items: ordered.slice(0, safeLimit)
  };
}

export function buildMarketplaceBrowseUrl({
  categoryId = '',
  partId = '',
  position = '',
  make = '',
  model = '',
  year = '',
  engineCC = '',
  engine_cc = ''
} = {}) {
  const params = new URLSearchParams();
  const partRec = partId ? getPartRecord(partId, categoryId) : null;
  const catRec = getCategoryRecord(categoryId || partRec?.category_id);
  const normVehicle = normalizeVehicleFilter({ make, model, year, engineCC: engineCC || engine_cc });

  if (normVehicle.make) params.set('make', normVehicle.make);
  if (normVehicle.model) params.set('model', normVehicle.model);
  if (normVehicle.year) params.set('year', normVehicle.year);
  if (normVehicle.engineCC) params.set('engine_cc', normVehicle.engineCC);

  if (catRec) {
    params.set('category', catRec.name_ar);
    params.set('categoryId', catRec.id);
  }
  if (partRec) {
    params.set('part', partRec.name_ar);
    params.set('partId', partRec.id);
    if (partRec.position_type !== POSITION_TYPES.NONE && position) {
      const normalizedPos = normalizePositionValue(position, partRec.position_type);
      if (normalizedPos) params.set('position', normalizedPos);
    }
  }

  const qs = params.toString();
  return qs ? `/listing_page?${qs}` : '/listing_page';
}

export function buildSellerAddPartUrl({
  categoryId = '',
  partId = '',
  position = '',
  make = '',
  model = '',
  year = '',
  engineCC = '',
  engine_cc = ''
} = {}) {
  const params = new URLSearchParams();
  const partRec = partId ? getPartRecord(partId, categoryId) : null;
  const catRec = getCategoryRecord(categoryId || partRec?.category_id);
  const normVehicle = normalizeVehicleFilter({ make, model, year, engineCC: engineCC || engine_cc });

  if (catRec) {
    params.set('categoryId', catRec.id);
    params.set('category', catRec.name_ar);
  }
  if (partRec) {
    params.set('partId', partRec.id);
    params.set('part', partRec.name_ar);
    if (partRec.position_type !== POSITION_TYPES.NONE && position) {
      const normalizedPos = normalizePositionValue(position, partRec.position_type);
      if (normalizedPos) params.set('position', normalizedPos);
    }
  }
  if (normVehicle.make) params.set('make', normVehicle.make);
  if (normVehicle.model) params.set('model', normVehicle.model);
  if (normVehicle.year) params.set('year', normVehicle.year);
  if (normVehicle.engineCC) params.set('engine_cc', normVehicle.engineCC);

  const qs = params.toString();
  return qs ? `/seller_product_creation?${qs}` : '/seller_product_creation';
}

export function parseVisualFinderUrlState(search = '', { storage, includeConsumables = SHOW_CONSUMABLES } = {}) {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));

  const rawCategory = params.get('categoryId') || params.get('category') || '';
  const rawPart = params.get('partId') || params.get('part') || '';
  const rawPosition = params.get('position') || '';

  let partRec = rawPart ? getPartRecord(rawPart, rawCategory) : null;
  if (partRec && !isPartVisibleInFinder(partRec, { includeConsumables })) {
    partRec = null;
  }
  const catRec = getCategoryRecord(rawCategory || partRec?.category_id);

  let position = '';
  if (partRec && partRec.position_type !== POSITION_TYPES.NONE && rawPosition) {
    position = normalizePositionValue(rawPosition, partRec.position_type) || '';
  }

  const urlVehicle = normalizeVehicleFilter({
    make: params.get('make') || '',
    model: params.get('model') || '',
    year: params.get('year') || '',
    engineCC: params.get('engine_cc') || params.get('engineCC') || ''
  });

  const explicitlyCleared = params.get('vehicle') === 'all';
  let vehicle = urlVehicle;
  if (!hasActiveVehicleFilter(urlVehicle) && !explicitlyCleared) {
    // The explicitly saved car ("عربيتي") wins over the implicit
    // last-searched vehicle as the diagram's vehicle context.
    const savedCar = loadSavedCarForLoggedInUser(storage || undefined);
    const saved = savedCar?.make
      ? savedCar
      : (storage ? loadLastVehicle(storage) : loadLastVehicle());
    if (saved && saved.make) {
      vehicle = normalizeVehicleFilter(saved);
    }
  }

  return {
    categoryId: catRec ? catRec.id : '',
    partId: partRec ? partRec.id : '',
    position,
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.year,
    engineCC: vehicle.engineCC
  };
}

export function serializeVisualFinderUrlState({
  categoryId = '',
  partId = '',
  position = '',
  make = '',
  model = '',
  year = '',
  engineCC = '',
  engine_cc = '',
  vehicleExplicitlyCleared = false
} = {}) {
  const params = new URLSearchParams();
  const normVehicle = normalizeVehicleFilter({ make, model, year, engineCC: engineCC || engine_cc });

  if (categoryId) params.set('categoryId', categoryId);
  if (partId) params.set('partId', partId);
  if (partId && position) params.set('position', position);

  if (hasActiveVehicleFilter(normVehicle)) {
    if (normVehicle.make) params.set('make', normVehicle.make);
    if (normVehicle.model) params.set('model', normVehicle.model);
    if (normVehicle.year) params.set('year', normVehicle.year);
    if (normVehicle.engineCC) params.set('engine_cc', normVehicle.engineCC);
  } else if (vehicleExplicitlyCleared) {
    params.set('vehicle', 'all');
  }

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function syncVisualFinderVehiclePersistence(vehicle = {}, storage) {
  const norm = normalizeVehicleFilter(vehicle);
  if (norm.make) {
    return storage ? saveLastVehicle(norm, storage) : saveLastVehicle(norm);
  }
  return storage ? clearLastVehicle(storage) : clearLastVehicle();
}

export {
  CATALOG_CATEGORIES,
  CATALOG_PARTS,
  FULL_CAR_DIAGRAM_ID,
  POSITION_TYPES,
  SHOW_CONSUMABLES,
  VISUAL_DIAGRAMS,
  formatPartWithPosition,
  getBuiltInDiagram,
  getBuiltInDiagramIds,
  getCategoryRecord,
  getPartRecord,
  getPositionLabel,
  getPositionOptions,
  getUnpinnedCategoryParts,
  hasBuiltInCategoryDiagram,
  validateBuiltInDiagramsAgainstCatalog
};
