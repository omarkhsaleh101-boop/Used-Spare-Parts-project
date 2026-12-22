/**
 * Printable Seller Onboarding Checklist Generator (نموذج جرد وتوريد قطع الغيار)
 *
 * Dynamically renders a print-ready Arabic RTL A4 catalog checklist directly from
 * `/src/shared/lib/product-categories.js` (CATALOG_CATEGORIES, POSITION_TYPES, SHOW_CONSUMABLES).
 * Pure, framework-free ESM module usable in both the Admin Dashboard browser runtime
 * and Node.js unit tests.
 */

import {
  CATALOG_CATEGORIES,
  POSITION_TYPES,
  SHOW_CONSUMABLES
} from '../../shared/lib/product-categories.js';
import { escapeHtml } from '../../shared/lib/html-utils.js';
import { formatEngineCCLabel, normalizeEngineCC } from '../../data/engineDisplacements.js';

export const CHECKLIST_THEMES = Object.freeze({
  BRANDED: 'branded',
  BW: 'bw'
});

export const CHECKLIST_CONDITIONS = Object.freeze([
  { id: 'import', labelAr: 'استيراد', labelEn: 'Imported' },
  { id: 'new', labelAr: 'جديد', labelEn: 'New' }
]);

export const POSITION_LEGEND_ITEMS = Object.freeze([
  { code: 'أ.ي', label: 'أمامي يمين' },
  { code: 'أ.ش', label: 'أمامي شمال' },
  { code: 'خ.ي', label: 'خلفي يمين' },
  { code: 'خ.ش', label: 'خلفي شمال' },
  { code: 'طقم', label: 'طقم كامل' }
]);

export const CHECKLIST_EXTRA_ROWS_COUNT = 12;

const CATEGORY_ACCENTS = Object.freeze({
  engine_transmission_drivetrain: { accent: '#0f172a', soft: '#f1f5f9', border: '#cbd5e1', icon: '#1e293b' },
  suspension_steering: { accent: '#1d4ed8', soft: '#eff6ff', border: '#bfdbfe', icon: '#1d4ed8' },
  brakes: { accent: '#b91c1c', soft: '#fef2f2', border: '#fecaca', icon: '#b91c1c' },
  cooling_system: { accent: '#0369a1', soft: '#f0f9ff', border: '#bae6fd', icon: '#0369a1' },
  air_conditioning: { accent: '#0f766e', soft: '#f0fdfa', border: '#99f6e4', icon: '#0f766e' },
  electrical_controls: { accent: '#b45309', soft: '#fffbeb', border: '#fde68a', icon: '#b45309' },
  body_exterior: { accent: '#334155', soft: '#f8fafc', border: '#cbd5e1', icon: '#334155' },
  lights_mirrors: { accent: '#a16207', soft: '#fefce8', border: '#fef08a', icon: '#a16207' },
  interior_cabin: { accent: '#4338ca', soft: '#eef2ff', border: '#c7d2fe', icon: '#4338ca' },
  fuel_filters: { accent: '#15803d', soft: '#f0fdf4', border: '#bbf7d0', icon: '#15803d' }
});

/**
 * Custom vector automotive SVG illustrations for all 10 Main Categories.
 * Every SVG uses `currentColor` and crisp geometric strokes so both Branded Color
 * and Ink-Saver B&W laser prints remain razor-sharp at 300+ DPI.
 */
export const CATEGORY_SVG_ICONS = Object.freeze({
  // 1. Engine block & gear
  engine_transmission_drivetrain: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M9 11h11v3h4l3 3v7h-3v2H10l-3-3v-7h2v-5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M12 8h6M15 8v3M5 15v8M5 19h2M27 17h3v5h-3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="17.5" cy="19.5" r="3.2" stroke="currentColor" stroke-width="1.7"/>
    <path d="M17.5 14.8v1.2M17.5 23v1.2M12.8 19.5H14M21 19.5h1.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`,

  // 2. Shock absorber coil & steering wheel
  suspension_steering: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M10.5 6v4M10.5 26v4M8 10h5M8 26h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M8 12.5l5 2.3-5 2.3 5 2.3-5 2.3 5 2.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="24.5" cy="18" r="6.8" stroke="currentColor" stroke-width="1.8"/>
    <circle cx="24.5" cy="18" r="1.9" stroke="currentColor" stroke-width="1.6"/>
    <path d="M18.2 16.5h4.5M26.3 16.5h4.5M24.5 20v4.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
  </svg>`,

  // 3. Brake rotor & caliper
  brakes: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <circle cx="17" cy="18" r="10.5" stroke="currentColor" stroke-width="1.8"/>
    <circle cx="17" cy="18" r="4.2" stroke="currentColor" stroke-width="1.7"/>
    <circle cx="17" cy="18" r="1.4" fill="currentColor"/>
    <path d="M23.5 9.5c3.8 2.1 6.2 5.4 6.2 8.5s-2.4 6.4-6.2 8.5l-2.3-3.2c2.2-1.4 3.4-3.3 3.4-5.3s-1.2-3.9-3.4-5.3l2.3-3.2Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="currentColor" fill-opacity="0.12"/>
    <circle cx="11.5" cy="13.5" r="0.9" fill="currentColor"/>
    <circle cx="10.2" cy="18" r="0.9" fill="currentColor"/>
    <circle cx="11.5" cy="22.5" r="0.9" fill="currentColor"/>
  </svg>`,

  // 4. Radiator & cooling fan
  cooling_system: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="6" y="8" width="24" height="20" rx="2.5" stroke="currentColor" stroke-width="1.8"/>
    <path d="M11 8v20M25 8v20M11 12.5h14M11 23.5h14M14 5.5h5v2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <circle cx="18" cy="18" r="4.5" stroke="currentColor" stroke-width="1.6"/>
    <path d="M18 13.7c1.2.4 1.6 1.8.8 3.2M22.2 18c-.4 1.2-1.8 1.6-3.2.8M18 22.3c-1.2-.4-1.6-1.8-.8-3.2M13.8 18c.4-1.2 1.8-1.6 3.2-.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <circle cx="18" cy="18" r="1.2" fill="currentColor"/>
  </svg>`,

  // 5. Snowflake & A/C compressor pulse
  air_conditioning: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M18 5.5v25M7.2 11.8l21.6 12.4M28.8 11.8L7.2 24.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M15.2 8.2L18 11l2.8-2.8M15.2 27.8L18 25l2.8 2.8M8.3 15.5l3.7-1-.9-3.8M27.7 20.5l-3.7 1 .9 3.8M24.9 10.7l-.9 3.8 3.7 1M11.1 25.3l.9-3.8-3.7-1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="18" cy="18" r="2.6" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.6"/>
  </svg>`,

  // 6. Car battery & lightning bolt
  electrical_controls: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="6" y="11" width="24" height="17" rx="2.5" stroke="currentColor" stroke-width="1.8"/>
    <path d="M10 11V8.5h4V11M22 11V8.5h4V11" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M10.5 16.5h3M12 15v3M22.5 16.5h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M19.3 13.5l-4 6h3.2l-1.5 5 4.2-6.2h-3.1l1.2-4.8Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
  </svg>`,

  // 7. Car door & chassis body
  body_exterior: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M8 18.5L14.5 9h13.5v18.5H8v-9Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M11.5 17.8l4.5-6.3h9.5v6.3h-14Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" fill="currentColor" fill-opacity="0.08"/>
    <path d="M21 21.2h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <path d="M8 23.5h20" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2 2"/>
  </svg>`,

  // 8. Car headlight & light beam
  lights_mirrors: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M15.5 10C10.2 10 6.5 13.6 6.5 18s3.7 8 9 8h2.5V10h-2.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="currentColor" fill-opacity="0.1"/>
    <path d="M21.5 12l8-2.2M21.5 16h8.5M21.5 20h8.5M21.5 24l8 2.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
  </svg>`,

  // 9. Car seat & cabin interior
  interior_cabin: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="10.5" y="6.5" width="7" height="4.5" rx="1.8" stroke="currentColor" stroke-width="1.7"/>
    <path d="M11.5 11.5l1.5 11h11.5a2.2 2.2 0 0 1 2.2 2.2v1.8H11a2.5 2.5 0 0 1-2.5-2.2L7.2 13.2a2 2 0 0 1 2-2.2h2.3Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="currentColor" fill-opacity="0.08"/>
    <path d="M11 26.5v3M24 26.5v3M8.5 29.5h18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
  </svg>`,

  // 10. Fuel pump / oil filter
  fuel_filters: `<svg class="chk-cat-svg" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="7.5" y="8" width="14" height="20" rx="2.2" stroke="currentColor" stroke-width="1.8"/>
    <rect x="10.5" y="11.5" width="8" height="5.5" rx="1" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.1"/>
    <path d="M6 28h17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M21.5 14h2.8a2 2 0 0 1 2 2v6.5a2 2 0 0 0 4 0V13.5l-2.8-3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14.5 20.5c1.3 1.7 2 2.7 2 3.6a2 2 0 1 1-4 0c0-.9.7-1.9 2-3.6Z" fill="currentColor"/>
  </svg>`
});

export function getCategorySvgIcon(categoryId) {
  return CATEGORY_SVG_ICONS[categoryId] || CATEGORY_SVG_ICONS.engine_transmission_drivetrain;
}

/**
 * Renders the top-down Car Orientation Blueprint SVG paired beside the Position Legend.
 * Clearly shows Front/Rear and Right/Left from the driver's perspective with all 4 corner tags:
 * أ.ي (أمامي يمين), أ.ش (أمامي شمال), خ.ي (خلفي يمين), خ.ش (خلفي شمال).
 */
export function renderCarOrientationBlueprintSvg(theme = CHECKLIST_THEMES.BRANDED) {
  const isBw = theme === CHECKLIST_THEMES.BW;
  const bodyStroke = isBw ? '#111827' : '#0f172a';
  const bodyFill = isBw ? '#f3f4f6' : '#f8fafc';
  const glassFill = isBw ? '#e5e7eb' : '#dbeafe';
  const wheelFill = isBw ? '#111827' : '#1e293b';
  const tagBg = isBw ? '#ffffff' : '#0f172a';
  const tagText = isBw ? '#111827' : '#ffffff';
  const tagBorder = isBw ? '#111827' : '#0f172a';
  const lineColor = isBw ? '#4b5563' : '#2563eb';
  const mutedText = isBw ? '#374151' : '#475569';

  return `<svg class="chk-blueprint-svg" viewBox="0 0 260 124" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="دليل اتجاهات السيارة الأربعة">
    <!-- Front / Rear Axis Labels -->
    <text x="130" y="11" text-anchor="middle" font-family="Cairo, sans-serif" font-size="9.5" font-weight="800" fill="${bodyStroke}">▲ أمام السيارة (الكبوت)</text>
    <text x="130" y="120" text-anchor="middle" font-family="Cairo, sans-serif" font-size="9" font-weight="700" fill="${mutedText}">▼ خلف السيارة (الشنطة)</text>

    <!-- Car Wheels (4 corners) -->
    <rect x="94" y="28" width="7" height="19" rx="2.5" fill="${wheelFill}"/>
    <rect x="159" y="28" width="7" height="19" rx="2.5" fill="${wheelFill}"/>
    <rect x="94" y="76" width="7" height="19" rx="2.5" fill="${wheelFill}"/>
    <rect x="159" y="76" width="7" height="19" rx="2.5" fill="${wheelFill}"/>

    <!-- Side Mirrors -->
    <path d="M98 44l-6 2.5 1 3.5 5-1.5" fill="${bodyFill}" stroke="${bodyStroke}" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M162 44l6 2.5-1 3.5-5-1.5" fill="${bodyFill}" stroke="${bodyStroke}" stroke-width="1.3" stroke-linejoin="round"/>

    <!-- Main Car Chassis Silhouette -->
    <path d="M107 18h46c5.5 0 9 5 9 13v61c0 8-3.5 13-9 13h-46c-5.5 0-9-5-9-13V31c0-8 3.5-13 9-13Z" fill="${bodyFill}" stroke="${bodyStroke}" stroke-width="1.8"/>

    <!-- Hood contour & headlights -->
    <path d="M106 20.5c3-1 6-1 8 0M146 20.5c2-1 5-1 8 0" stroke="${lineColor}" stroke-width="2" stroke-linecap="round"/>
    <path d="M108 26h44" stroke="${bodyStroke}" stroke-opacity="0.25" stroke-width="1"/>

    <!-- Windshield & Rear Window & Roof -->
    <path d="M105 40c6-3 44-3 50 0l-4 13h-42l-4-13Z" fill="${glassFill}" stroke="${bodyStroke}" stroke-width="1.3" stroke-linejoin="round"/>
    <rect x="109" y="53" width="42" height="24" rx="4" fill="#ffffff" stroke="${bodyStroke}" stroke-width="1.2"/>
    <path d="M109 77h42l3.5 11c-6 2.5-43 2.5-49 0l3.5-11Z" fill="${glassFill}" stroke="${bodyStroke}" stroke-width="1.3" stroke-linejoin="round"/>

    <!-- Center Crosshair Guides -->
    <line x1="130" y1="22" x2="130" y2="101" stroke="${bodyStroke}" stroke-opacity="0.2" stroke-width="1" stroke-dasharray="2.5 2.5"/>
    <line x1="99" y1="62" x2="161" y2="62" stroke="${bodyStroke}" stroke-opacity="0.2" stroke-width="1" stroke-dasharray="2.5 2.5"/>

    <!-- Connector Lines to 4 Corner Badges -->
    <!-- Top-Right (Front Right = أ.ي) -->
    <path d="M167 36h18" stroke="${lineColor}" stroke-width="1.3" stroke-dasharray="2 2"/>
    <circle cx="166" cy="36" r="2.2" fill="${lineColor}"/>
    <rect x="186" y="25" width="68" height="22" rx="4" fill="${tagBg}" stroke="${tagBorder}" stroke-width="1.2"/>
    <text x="220" y="39.5" text-anchor="middle" font-family="Cairo, sans-serif" font-size="9.5" font-weight="800" fill="${tagText}">أ.ي • أمامي يمين</text>

    <!-- Top-Left (Front Left = أ.ش) -->
    <path d="M93 36H75" stroke="${lineColor}" stroke-width="1.3" stroke-dasharray="2 2"/>
    <circle cx="94" cy="36" r="2.2" fill="${lineColor}"/>
    <rect x="6" y="25" width="68" height="22" rx="4" fill="${tagBg}" stroke="${tagBorder}" stroke-width="1.2"/>
    <text x="40" y="39.5" text-anchor="middle" font-family="Cairo, sans-serif" font-size="9.5" font-weight="800" fill="${tagText}">أ.ش • أمامي شمال</text>

    <!-- Bottom-Right (Rear Right = خ.ي) -->
    <path d="M167 86h18" stroke="${lineColor}" stroke-width="1.3" stroke-dasharray="2 2"/>
    <circle cx="166" cy="86" r="2.2" fill="${lineColor}"/>
    <rect x="186" y="75" width="68" height="22" rx="4" fill="${tagBg}" stroke="${tagBorder}" stroke-width="1.2"/>
    <text x="220" y="89.5" text-anchor="middle" font-family="Cairo, sans-serif" font-size="9.5" font-weight="800" fill="${tagText}">خ.ي • خلفي يمين</text>

    <!-- Bottom-Left (Rear Left = خ.ش) -->
    <path d="M93 86H75" stroke="${lineColor}" stroke-width="1.3" stroke-dasharray="2 2"/>
    <circle cx="94" cy="86" r="2.2" fill="${lineColor}"/>
    <rect x="6" y="75" width="68" height="22" rx="4" fill="${tagBg}" stroke="${tagBorder}" stroke-width="1.2"/>
    <text x="40" y="89.5" text-anchor="middle" font-family="Cairo, sans-serif" font-size="9.5" font-weight="800" fill="${tagText}">خ.ش • خلفي شمال</text>
  </svg>`;
}

/**
 * Returns default checklist configuration matching the marketplace catalog flags.
 */
export function getDefaultChecklistConfig() {
  return {
    sellerName: '',
    sellerPhone: '',
    vehicleMake: '',
    vehicleModel: '',
    vehicleYear: '',
    vehicleEngineCC: '',
    defaultCondition: '',
    selectedCategoryIds: CATALOG_CATEGORIES.map((category) => category.id),
    includeConsumables: false,
    includePriceColumn: false,
    theme: CHECKLIST_THEMES.BRANDED
  };
}

/**
 * Normalizes user/admin configuration safely.
 */
export function normalizeChecklistConfig(rawConfig = {}) {
  const defaults = getDefaultChecklistConfig();
  const validCategoryIds = new Set(CATALOG_CATEGORIES.map((category) => category.id));
  const selectedIds = Array.isArray(rawConfig.selectedCategoryIds)
    ? rawConfig.selectedCategoryIds.filter((id) => validCategoryIds.has(id))
    : defaults.selectedCategoryIds;

  const validConditions = new Set(['', 'import', 'new']);
  const rawCondition = String(rawConfig.defaultCondition || '').trim().toLowerCase();
  const defaultCondition = validConditions.has(rawCondition) ? rawCondition : '';

  const theme = rawConfig.theme === CHECKLIST_THEMES.BW
    ? CHECKLIST_THEMES.BW
    : CHECKLIST_THEMES.BRANDED;

  return {
    sellerName: String(rawConfig.sellerName || '').trim().slice(0, 120),
    sellerPhone: String(rawConfig.sellerPhone || '').trim().slice(0, 40),
    vehicleMake: String(rawConfig.vehicleMake || '').trim().slice(0, 80),
    vehicleModel: String(rawConfig.vehicleModel || '').trim().slice(0, 80),
    vehicleYear: String(rawConfig.vehicleYear || '').trim().slice(0, 40),
    vehicleEngineCC: String(rawConfig.vehicleEngineCC || '').trim().slice(0, 40),
    defaultCondition,
    selectedCategoryIds: selectedIds,
    includeConsumables: rawConfig.includeConsumables === undefined
      ? defaults.includeConsumables
      : Boolean(rawConfig.includeConsumables),
    includePriceColumn: Boolean(rawConfig.includePriceColumn),
    theme
  };
}

/**
 * Dynamically filters `CATALOG_CATEGORIES` based on selected categories and consumables toggle.
 * Never duplicates catalog items.
 */
export function getFilteredCatalogForChecklist(config = {}) {
  const normalized = normalizeChecklistConfig(config);
  const selectedSet = new Set(normalized.selectedCategoryIds);

  const categories = [];
  let totalParts = 0;
  let hiddenConsumables = 0;

  for (const category of CATALOG_CATEGORIES) {
    if (!selectedSet.has(category.id)) continue;

    const parts = [];
    for (const part of category.parts) {
      if (part.is_consumable && !normalized.includeConsumables) {
        hiddenConsumables += 1;
        continue;
      }
      parts.push(part);
    }

    if (parts.length > 0) {
      categories.push({
        id: category.id,
        name_ar: category.name_ar,
        name_en: category.name_en,
        parts
      });
      totalParts += parts.length;
    }
  }

  return {
    categories,
    totalCategories: categories.length,
    totalParts,
    hiddenConsumables
  };
}

function isBundlePart(part) {
  return Array.isArray(part?.included_components) && part.included_components.length > 0;
}

function isWideSimplePart(part) {
  return String(part?.name_ar || '').length > 34;
}

function isFullWidthDirectionalPart(part, includePriceColumn = false) {
  const threshold = (includePriceColumn && part?.position_type === POSITION_TYPES.FOUR_CORNERS) ? 22 : 26;
  return String(part?.name_ar || '').length > threshold;
}

/**
 * Estimates printable vertical height (in mm) of a category card so the A4 paginator
 * places all 10 categories cleanly onto 2 balanced A4 pages without ever splitting a card.
 */
function estimateCategoryHeightMm(category, includePriceColumn = false) {
  const bundleParts = category.parts.filter((part) => isBundlePart(part));
  const simpleParts = category.parts.filter((part) => !isBundlePart(part) && part.position_type === POSITION_TYPES.NONE);
  const directionalParts = category.parts.filter((part) => !isBundlePart(part) && part.position_type !== POSITION_TYPES.NONE);

  const bundleRowHeight = includePriceColumn ? 5.6 : 5.3;
  const simpleRowHeight = includePriceColumn ? 5.1 : 4.8;
  const directionalRowHeight = includePriceColumn ? 5.3 : 5.0;
  const simpleSlots = simpleParts.reduce((sum, part) => sum + (isWideSimplePart(part) ? 2 : 1), 0);
  const simpleRows = Math.ceil(simpleSlots / 4);
  const fullWidthDirCount = directionalParts.filter((part) => isFullWidthDirectionalPart(part, includePriceColumn)).length;
  const pairedDirCount = directionalParts.length - fullWidthDirCount;
  const directionalRows = Math.ceil(pairedDirCount / 2) + fullWidthDirCount;

  const headerAndChromeMm = 7.4;
  return headerAndChromeMm + (bundleParts.length * bundleRowHeight) + (simpleRows * simpleRowHeight) + (directionalRows * directionalRowHeight);
}

/**
 * Splits filtered categories into discrete A4 portrait pages (190mm × 277mm printable area)
 * while reserving space on Page 1 for the seller/vehicle info box, and reserving space on
 * the final page for the Extra Parts & Notes box.
 */
export function paginateChecklistPages(categories, { includePriceColumn = false } = {}) {
  const PAGE_1_BUDGET_MM = 232;
  const CONTINUATION_PAGE_BUDGET_MM = 258;
  const EXTRA_NOTES_BOX_MM = 58;
  const SECTION_GAP_MM = 2.4;

  if (!Array.isArray(categories) || categories.length === 0) {
    return [{ pageNumber: 1, totalPages: 1, categories: [], includeExtraNotes: true }];
  }

  const pages = [];
  let currentCategories = [];
  let currentUsedMm = 0;

  const getCurrentBudget = () => (pages.length === 0 ? PAGE_1_BUDGET_MM : CONTINUATION_PAGE_BUDGET_MM);

  for (const category of categories) {
    const heightMm = estimateCategoryHeightMm(category, includePriceColumn);
    const neededMm = currentCategories.length > 0 ? heightMm + SECTION_GAP_MM : heightMm;
    const budget = getCurrentBudget();

    if (currentCategories.length > 0 && currentUsedMm + neededMm > budget) {
      pages.push({
        pageNumber: pages.length + 1,
        categories: currentCategories,
        usedMm: currentUsedMm,
        includeExtraNotes: false
      });
      currentCategories = [category];
      currentUsedMm = heightMm;
    } else {
      currentCategories.push(category);
      currentUsedMm += neededMm;
    }
  }

  if (currentCategories.length > 0) {
    pages.push({
      pageNumber: pages.length + 1,
      categories: currentCategories,
      usedMm: currentUsedMm,
      includeExtraNotes: false
    });
  }

  const lastPage = pages[pages.length - 1];
  const lastBudget = pages.length === 1 ? PAGE_1_BUDGET_MM : CONTINUATION_PAGE_BUDGET_MM;
  if (lastPage.usedMm + EXTRA_NOTES_BOX_MM + SECTION_GAP_MM <= lastBudget) {
    lastPage.includeExtraNotes = true;
  } else {
    pages.push({
      pageNumber: pages.length + 1,
      categories: [],
      usedMm: EXTRA_NOTES_BOX_MM,
      includeExtraNotes: true
    });
  }

  return pages.map((page, index) => ({
    pageNumber: index + 1,
    totalPages: pages.length,
    categories: page.categories,
    includeExtraNotes: page.includeExtraNotes
  }));
}

function renderCheckboxHtml(label = '', checked = false) {
  const boxClass = checked ? 'chk-box chk-box--checked' : 'chk-box';
  const mark = checked
    ? '<svg class="chk-box-tick" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.2 6.2l2.6 2.6 5-5.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '';
  const boxHtml = `<span class="${boxClass}" aria-hidden="true">${mark}</span>`;
  if (!label) return boxHtml;
  return `<span class="chk-option">${boxHtml}<span class="chk-option-label">${escapeHtml(label)}</span></span>`;
}

function renderPriceBlankHtml(includePriceColumn) {
  if (!includePriceColumn) return '';
  return '<span class="chk-price-blank" aria-label="السعر"><span class="chk-price-dots"></span><span class="chk-price-unit">ج</span></span>';
}

function getDirectionalChoicesForPart(part) {
  const positionType = typeof part === 'string' ? part : part?.position_type;
  const omitSet = typeof part === 'object' && Boolean(part?.omit_set_option);
  switch (positionType) {
    case POSITION_TYPES.FOUR_CORNERS:
      return omitSet ? ['أ.ي', 'أ.ش', 'خ.ي', 'خ.ش'] : ['أ.ي', 'أ.ش', 'خ.ي', 'خ.ش', 'طقم'];
    case POSITION_TYPES.FRONT_REAR:
      return omitSet ? ['أمامي', 'خلفي'] : ['أمامي', 'خلفي', 'طقم'];
    case POSITION_TYPES.LEFT_RIGHT:
      return omitSet ? ['يمين', 'شمال'] : ['يمين', 'شمال', 'طقم'];
    default:
      return [];
  }
}

function assignGridRowMeta(items, columns, getSpan) {
  const placed = [];
  let rowIndex = 0;
  let col = 0;
  for (const item of items) {
    const span = Math.min(columns, Math.max(1, getSpan(item)));
    if (col > 0 && col + span > columns) {
      rowIndex += 1;
      col = 0;
    }
    placed.push({
      item,
      span,
      rowIndex,
      colIndex: col
    });
    col += span;
    if (col >= columns) {
      rowIndex += 1;
      col = 0;
    }
  }
  const lastRowIndex = placed.length > 0 ? placed[placed.length - 1].rowIndex : 0;
  return placed.map((entry) => ({
    ...entry,
    hasVerticalDivider: entry.colIndex > 0,
    isLastRow: entry.rowIndex === lastRowIndex
  }));
}

function renderBundlePartRow(part, includePriceColumn, isLast) {
  const components = Array.isArray(part.included_components) ? part.included_components : [];
  const lastClass = isLast ? ' chk-cell--last-row' : '';
  return `<div class="chk-part-row chk-part-row--bundle${lastClass}" data-part-id="${escapeHtml(part.id)}" data-position-type="none" data-dynamic-components="true">
    <div class="chk-bundle-title-group">
      ${renderCheckboxHtml('')}
      <span class="chk-part-name chk-part-name--bundle">${escapeHtml(part.name_ar)}</span>
      <span class="chk-bundle-hint">(حدد المشمول):</span>
    </div>
    <div class="chk-bundle-components">
      ${components.map((label) => renderCheckboxHtml(label)).join('')}
    </div>
    ${renderPriceBlankHtml(includePriceColumn)}
  </div>`;
}

function renderSimplePartRow(entry, includePriceColumn) {
  const { item: part, span, hasVerticalDivider, isLastRow } = entry;
  const consumableTag = part.is_consumable
    ? '<span class="chk-consumable-mark" title="قطعة استهلاكية">• استهلاكي</span>'
    : '';
  const spanClass = span > 1 ? ' chk-part-row--simple-span2' : '';
  const dividerClass = hasVerticalDivider ? ' chk-cell--has-divider' : '';
  const lastRowClass = isLastRow ? ' chk-cell--last-row' : '';
  return `<div class="chk-part-row chk-part-row--simple${spanClass}${dividerClass}${lastRowClass}" data-part-id="${escapeHtml(part.id)}" data-position-type="none">
    <div class="chk-part-main">
      ${renderCheckboxHtml('')}
      <span class="chk-part-name">${escapeHtml(part.name_ar)}</span>${consumableTag}
    </div>
    ${renderPriceBlankHtml(includePriceColumn)}
  </div>`;
}

function renderDirectionalPartRow(entry, includePriceColumn) {
  const { item: part, span, hasVerticalDivider, isLastRow } = entry;
  const choices = getDirectionalChoicesForPart(part);
  const consumableTag = part.is_consumable
    ? '<span class="chk-consumable-mark" title="قطعة استهلاكية">• استهلاكي</span>'
    : '';
  const spanClass = span > 1 ? ' chk-part-row--dir-span' : '';
  const dividerClass = hasVerticalDivider ? ' chk-cell--has-divider' : '';
  const lastRowClass = isLastRow ? ' chk-cell--last-row' : '';

  return `<div class="chk-part-row chk-part-row--directional${spanClass}${dividerClass}${lastRowClass}" data-part-id="${escapeHtml(part.id)}" data-position-type="${escapeHtml(part.position_type)}">
    <div class="chk-part-dir-name">
      <span class="chk-part-name">${escapeHtml(part.name_ar)}</span>${consumableTag}
    </div>
    <div class="chk-part-dir-boxes">
      ${choices.map((label) => renderCheckboxHtml(label)).join('')}
    </div>
    ${renderPriceBlankHtml(includePriceColumn)}
  </div>`;
}

function renderCategorySectionHtml(category, { includePriceColumn, theme }) {
  const accent = CATEGORY_ACCENTS[category.id] || CATEGORY_ACCENTS.engine_transmission_drivetrain;
  const isBw = theme === CHECKLIST_THEMES.BW;
  const headerStyle = isBw
    ? ''
    : `style="--chk-cat-accent:${accent.accent};--chk-cat-soft:${accent.soft};--chk-cat-border:${accent.border};--chk-cat-icon:${accent.icon};"`;

  const bundleParts = category.parts.filter((part) => isBundlePart(part));
  const simpleParts = category.parts.filter((part) => !isBundlePart(part) && part.position_type === POSITION_TYPES.NONE);
  const directionalParts = category.parts.filter((part) => !isBundlePart(part) && part.position_type !== POSITION_TYPES.NONE);
  const orderedDirectionalParts = [
    ...directionalParts.filter((part) => !isFullWidthDirectionalPart(part, includePriceColumn)),
    ...directionalParts.filter((part) => isFullWidthDirectionalPart(part, includePriceColumn))
  ];

  const placedSimple = assignGridRowMeta(simpleParts, 4, (part) => (isWideSimplePart(part) ? 2 : 1));
  const placedDirectional = assignGridRowMeta(orderedDirectionalParts, 2, (part) => (isFullWidthDirectionalPart(part, includePriceColumn) ? 2 : 1));

  const bundleListHtml = bundleParts.length > 0
    ? `<div class="chk-bundle-list">${bundleParts.map((part, idx) => renderBundlePartRow(part, includePriceColumn, idx === bundleParts.length - 1)).join('')}</div>`
    : '';

  const simpleGridHtml = placedSimple.length > 0
    ? `<div class="chk-simple-grid">${placedSimple.map((entry) => renderSimplePartRow(entry, includePriceColumn)).join('')}</div>`
    : '';

  const directionalListHtml = placedDirectional.length > 0
    ? `<div class="chk-dir-list">${placedDirectional.map((entry) => renderDirectionalPartRow(entry, includePriceColumn)).join('')}</div>`
    : '';

  return `<section class="chk-category-card" data-category-id="${escapeHtml(category.id)}" ${headerStyle}>
    <header class="chk-category-header">
      <div class="chk-category-title-wrap">
        <span class="chk-category-icon">${getCategorySvgIcon(category.id)}</span>
        <h3 class="chk-category-title">${escapeHtml(category.name_ar)}</h3>
      </div>
      <span class="chk-category-count">${category.parts.length} قطعة</span>
    </header>
    <div class="chk-category-body">
      ${bundleListHtml}
      ${simpleGridHtml}
      ${directionalListHtml}
    </div>
  </section>`;
}

function renderInfoFieldHtml(label, value, extraClass = '') {
  const hasValue = Boolean(value);
  return `<div class="chk-info-field ${extraClass}">
    <span class="chk-info-label">${escapeHtml(label)}</span>
    <span class="chk-info-value ${hasValue ? 'chk-info-value--filled' : 'chk-info-value--blank'}">${hasValue ? escapeHtml(value) : '&nbsp;'}</span>
  </div>`;
}

function renderPage1TopHeaderHtml(config) {
  const conditionChecksHtml = CHECKLIST_CONDITIONS.map((item) =>
    renderCheckboxHtml(item.labelAr, config.defaultCondition === item.id)
  ).join('');
  const canonicalCC = normalizeEngineCC(config.vehicleEngineCC);
  const displayCC = canonicalCC ? formatEngineCCLabel(canonicalCC, 'ar') : config.vehicleEngineCC;

  return `
    <!-- Seller & Vehicle Details Box -->
    <section class="chk-info-box" aria-label="بيانات المحل والسيارة">
      <div class="chk-info-grid-row">
        ${renderInfoFieldHtml('اسم المحل / البائع:', config.sellerName, 'chk-info-field--wide')}
        ${renderInfoFieldHtml('رقم التليفون:', config.sellerPhone, 'chk-info-field--phone')}
        ${renderInfoFieldHtml('التاريخ:', '', 'chk-info-field--date')}
      </div>
      <div class="chk-info-grid-row">
        ${renderInfoFieldHtml('الماركة:', config.vehicleMake)}
        ${renderInfoFieldHtml('الموديل:', config.vehicleModel)}
        ${renderInfoFieldHtml('سنة الصنع:', config.vehicleYear, 'chk-info-field--year')}
        ${renderInfoFieldHtml('سعة المحرك (CC):', displayCC, 'chk-info-field--cc')}
        <div class="chk-info-field chk-info-field--condition">
          <span class="chk-info-label">الحالة:</span>
          <div class="chk-condition-options">${conditionChecksHtml}</div>
        </div>
      </div>
    </section>
  `;
}

function renderExtraPartsNotesBoxHtml(includePriceColumn) {
  const rows = [];
  for (let i = 1; i <= CHECKLIST_EXTRA_ROWS_COUNT; i += 1) {
    rows.push(`<div class="chk-extra-row">
      <span class="chk-extra-num">${i}.</span>
      <span class="chk-extra-line"></span>
      ${includePriceColumn ? '<span class="chk-extra-price">السعر: ................ ج</span>' : ''}
    </div>`);
  }

  return `<section class="chk-extra-box" aria-label="قطع إضافية أو ملاحظات أخرى">
    <header class="chk-extra-header">
      <h3 class="chk-extra-title">قطع إضافية أو ملاحظات أخرى</h3>
      <span class="chk-extra-sub">اكتب أي قطع غير مدرجة بالأعلى أو ملاحظات عن حالة القطع أو الضمان</span>
    </header>
    <div class="chk-extra-rows">
      ${rows.join('')}
    </div>
  </section>`;
}

function renderPageFooterHtml(pageNumber, totalPages) {
  return `<footer class="chk-page-footer">
    <span class="chk-footer-brand">سوق الأصلي — نموذج جرد البائعين</span>
    <span class="chk-footer-page">صفحة ${pageNumber} من ${totalPages}</span>
  </footer>`;
}

/**
 * Generates the complete printable HTML document (array of A4 `.checklist-a4-page` sheets)
 * along with metadata stats for the Admin Configurator summary bar.
 */
export function buildPrintableChecklistDocument(rawConfig = {}) {
  const config = normalizeChecklistConfig(rawConfig);
  const filtered = getFilteredCatalogForChecklist(config);
  const pages = paginateChecklistPages(filtered.categories, {
    includePriceColumn: config.includePriceColumn
  });

  const sheetsHtml = pages.map((page) => {
    const topBlock = page.pageNumber === 1 ? renderPage1TopHeaderHtml(config) : '';
    const categoriesHtml = page.categories.length > 0
      ? page.categories.map((category) =>
          renderCategorySectionHtml(category, {
            includePriceColumn: config.includePriceColumn,
            theme: config.theme
          })
        ).join('')
      : (page.pageNumber === 1 && filtered.totalParts === 0
        ? `<div class="chk-empty-notice">لم يتم اختيار أي تصنيفات — اختر تصنيفاً واحداً على الأقل من لوحة الإعدادات لإظهار قطع الغيار.</div>`
        : '');
    const extraBoxHtml = page.includeExtraNotes
      ? renderExtraPartsNotesBoxHtml(config.includePriceColumn)
      : '';

    return `<article class="checklist-a4-page" data-page-number="${page.pageNumber}" data-total-pages="${page.totalPages}">
      <div class="chk-page-content">
        ${topBlock}
        <div class="chk-categories-stack">
          ${categoriesHtml}
        </div>
        ${extraBoxHtml}
      </div>
      ${renderPageFooterHtml(page.pageNumber, page.totalPages)}
    </article>`;
  }).join('');

  const html = `<div class="checklist-document" dir="rtl" lang="ar" data-checklist-theme="${escapeHtml(config.theme)}" data-price-column="${config.includePriceColumn ? 'on' : 'off'}">${sheetsHtml}</div>`;

  return {
    config,
    html,
    stats: {
      totalPages: pages.length,
      totalCategories: filtered.totalCategories,
      totalParts: filtered.totalParts,
      hiddenConsumables: filtered.hiddenConsumables
    }
  };
}

export function renderPrintableChecklistHtml(rawConfig = {}) {
  return buildPrintableChecklistDocument(rawConfig).html;
}
