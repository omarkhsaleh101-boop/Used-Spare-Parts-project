/**
 * Shared Seller Stocked Vehicles (Makes & Optional Models) Helpers
 * Normalizes, validates, formats, and matches seller vehicle specialties
 * against the canonical Egyptian vehicle catalog.
 */

import {
  getAllMakes,
  getMakeBySlug,
  getModelsForMake,
  normalizeVehicleSearchText,
  resolveCanonicalMake,
  resolveCanonicalModel
} from './vehicle-catalog.js';

const MAX_STOCKED_MAKES = 65;
const MAX_STOCKED_MODELS_TOTAL = 250;

/**
 * Normalizes and validates seller stocked makes & optional models against the canonical catalog.
 * - Unknown make/model values are safely ignored.
 * - Any valid model automatically includes its parent make in `stockedMakes`.
 * - Empty model arrays are omitted from `stockedModels` (meaning "all models for that make").
 */
export function normalizeSellerStockedVehicles({ stockedMakes = [], stockedModels = {} } = {}) {
  const makeSet = new Set();
  const normalizedModels = {};
  let totalModels = 0;

  if (Array.isArray(stockedMakes)) {
    for (const rawMake of stockedMakes) {
      if (makeSet.size >= MAX_STOCKED_MAKES) break;
      const canonical = resolveCanonicalMake(rawMake);
      if (canonical?.slug) {
        makeSet.add(canonical.slug);
      }
    }
  }

  if (stockedModels && typeof stockedModels === 'object' && !Array.isArray(stockedModels)) {
    for (const [rawMakeKey, rawModelList] of Object.entries(stockedModels)) {
      if (!Array.isArray(rawModelList) || rawModelList.length === 0) continue;
      const canonicalMake = resolveCanonicalMake(rawMakeKey);
      if (!canonicalMake?.slug) continue;

      if (!makeSet.has(canonicalMake.slug)) {
        if (makeSet.size >= MAX_STOCKED_MAKES) continue;
        makeSet.add(canonicalMake.slug);
      }

      const validModelSet = new Set();
      for (const rawModel of rawModelList) {
        if (totalModels >= MAX_STOCKED_MODELS_TOTAL) break;
        const resolved = resolveCanonicalModel(canonicalMake.slug, rawModel);
        const modelSlug = resolved?.model?.slug;
        if (modelSlug && !validModelSet.has(modelSlug)) {
          validModelSet.add(modelSlug);
          totalModels += 1;
        }
      }

      if (validModelSet.size > 0) {
        normalizedModels[canonicalMake.slug] = Array.from(validModelSet);
      }
    }
  }

  return {
    stockedMakes: Array.from(makeSet),
    stockedModels: normalizedModels
  };
}

/**
 * Returns structured bilingual display entries for a seller's stocked makes & optional models.
 */
export function getSellerSpecialtyEntries({ stockedMakes = [], stockedModels = {} } = {}, lang = 'ar') {
  const normalized = normalizeSellerStockedVehicles({ stockedMakes, stockedModels });
  const isEn = String(lang || 'ar').toLowerCase().startsWith('en');

  return normalized.stockedMakes
    .map(makeSlug => {
      const makeEntry = getMakeBySlug(makeSlug);
      if (!makeEntry) return null;
      const selectedModelSlugs = normalized.stockedModels[makeSlug] || [];
      const catalogModels = getModelsForMake(makeSlug) || [];
      const modelBySlug = new Map(catalogModels.map(m => [m.slug, m]));
      const models = selectedModelSlugs
        .map(slug => modelBySlug.get(slug))
        .filter(Boolean)
        .map(m => ({
          slug: m.slug,
          en: m.en,
          ar: m.ar,
          label: isEn ? m.en : m.ar
        }));

      return {
        makeSlug: makeEntry.slug,
        makeEn: makeEntry.en,
        makeAr: makeEntry.ar,
        makeLabel: isEn ? makeEntry.en : makeEntry.ar,
        models,
        allModels: models.length === 0
      };
    })
    .filter(Boolean);
}

/**
 * Builds a concise human-readable summary string (e.g. for dropdown hints or compact tables).
 */
export function formatSellerSpecialtiesSummary(
  { stockedMakes = [], stockedModels = {} } = {},
  { lang = 'en', maxMakes = 3, maxModelsPerMake = 2 } = {}
) {
  const entries = getSellerSpecialtyEntries({ stockedMakes, stockedModels }, lang);
  if (entries.length === 0) return '';

  const isEn = String(lang || 'en').toLowerCase().startsWith('en');
  const sep = isEn ? ', ' : '، ';
  const visible = entries.slice(0, maxMakes).map(entry => {
    if (entry.allModels) return entry.makeLabel;
    const shownModels = entry.models.slice(0, maxModelsPerMake).map(m => m.label);
    const remainingModels = entry.models.length - shownModels.length;
    const suffix = remainingModels > 0 ? ` +${remainingModels}` : '';
    return `${entry.makeLabel} (${shownModels.join(sep)}${suffix})`;
  });

  const remainingMakes = entries.length - visible.length;
  if (remainingMakes > 0) {
    visible.push(`+${remainingMakes}`);
  }
  return visible.join(sep);
}

/**
 * Returns combined bilingual search tokens for filtering sellers by stocked makes & models.
 */
export function buildSellerSpecialtiesSearchText({ stockedMakes = [], stockedModels = {} } = {}) {
  const entries = getSellerSpecialtyEntries({ stockedMakes, stockedModels }, 'en');
  if (entries.length === 0) return '';
  const parts = [];
  for (const entry of entries) {
    parts.push(entry.makeSlug, entry.makeEn, entry.makeAr);
    for (const model of entry.models) {
      parts.push(model.slug, model.en, model.ar);
    }
  }
  return parts.join(' ');
}

/**
 * Checks whether a seller's stocked makes/models match a custom request's free-text `car_details`.
 */
export function doesSellerMatchCarDetails(seller = {}, carDetails = '') {
  const normCar = normalizeVehicleSearchText(carDetails);
  if (!normCar) return false;
  const entries = getSellerSpecialtyEntries({
    stockedMakes: seller.stockedMakes || seller.stocked_makes || [],
    stockedModels: seller.stockedModels || seller.stocked_models || {}
  }, 'en');
  if (entries.length === 0) return false;

  for (const entry of entries) {
    const makeTokens = [entry.makeEn, entry.makeAr, entry.makeSlug]
      .map(t => normalizeVehicleSearchText(t))
      .filter(t => t.length >= 2);
    const makeMatched = makeTokens.some(token => normCar.includes(token));
    if (makeMatched) {
      if (entry.allModels) return true;
      // If seller specified models, still consider it a match if the make matches or any model matches
      const modelMatched = entry.models.some(m => {
        const modelTokens = [m.en, m.ar, m.slug]
          .map(t => normalizeVehicleSearchText(t))
          .filter(t => t.length >= 2);
        return modelTokens.some(token => normCar.includes(token));
      });
      return modelMatched || makeMatched;
    }
  }
  return false;
}

export { getAllMakes, getModelsForMake };
