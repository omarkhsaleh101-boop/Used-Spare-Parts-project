import {
  VEHICLE_YEAR_MAX,
  VEHICLE_YEAR_MIN,
  getActiveLanguage,
  getMakeLabel,
  getModelLabel,
  getVehicleYears,
  normalizeVehicleSearchText,
  resolveCanonicalMake,
  resolveCanonicalModel,
  searchMakes,
  searchModels
} from './vehicle-catalog.js';
import {
  CATALOG_CATEGORIES,
  OTHER_CATEGORY_NAME,
  OTHER_PART_NAME,
  getCategoryParts,
  getCategoryRecord,
  getPartRecord,
  isPartEngineCCSensitive
} from '../../product-categories.js?v=20261212-rims1';
import { escapeHtml } from '../../html-utils.js';
import {
  ENGINE_CC_OPTIONS,
  formatEngineCCLabel,
  getEngineCCOptionsForModel,
  normalizeEngineCC
} from '../data/engineDisplacements.js';

export const NESTED_SEARCH_STEPS = Object.freeze(['make', 'model', 'year', 'category', 'part']);
export const ALL_NESTED_SEARCH_STEPS = Object.freeze(['make', 'model', 'year', 'engine_cc', 'category', 'part']);

const COLUMN_WIDTH_BY_STEP = Object.freeze({
  make: 'w-[164px]',
  model: 'w-[184px]',
  year: 'w-[144px]',
  engine_cc: 'w-[162px]',
  category: 'w-[214px]',
  part: 'w-[228px]'
});

const COPY = Object.freeze({
  ar: {
    floatingLabel: 'فلتر العربية والقطعة',
    triggerPlaceholder: 'حدد عربيتك والقطعة',
    redirecting: 'اكتملت المواصفات · جارٍ فتح القطع المطابقة...',
    hintIdle: '',
    hintProgress: () => '',
    hintRedirecting: '',
    clearSelection: 'مسح الاختيار',
    popularBrands: 'الأكثر بحثاً',
    allBrands: 'باقي الماركات',
    showMoreBrands: (count) => `عرض باقي الماركات (+${count})`,
    showPopularOnly: 'الأكثر بحثاً فقط',
    showAllEngineCCs: 'عرض كل سعات المحرك...',
    showModelEngineCCsOnly: 'سعات هذا الموديل فقط',
    noResults: 'لا توجد نتائج',
    filterPlaceholder: 'بحث...',
    stepShort: {
      make: 'الماركة',
      model: 'الموديل',
      year: 'السنة',
      engine_cc: 'سعة المحرك',
      category: 'التصنيف',
      part: 'نوع القطعة'
    },
    stepTitles: {
      make: 'ماركة السيارة',
      model: 'الموديل',
      year: 'سنة الصنع',
      engine_cc: 'سعة المحرك (CC)',
      category: 'تصنيف القطعة',
      part: 'نوع القطعة'
    },
    engineCCRequiredTitle: 'سعة المحرك (مطلوب لهذه القطعة)'
  },
  en: {
    floatingLabel: 'Vehicle & Part Filter',
    triggerPlaceholder: 'Select your car & part',
    redirecting: 'All details selected · Opening matching parts...',
    hintIdle: '',
    hintProgress: () => '',
    hintRedirecting: '',
    clearSelection: 'Clear selection',
    popularBrands: 'Popular',
    allBrands: 'More Brands',
    showMoreBrands: (count) => `Show all brands (+${count})`,
    showPopularOnly: 'Popular only',
    showAllEngineCCs: 'Show all engine sizes...',
    showModelEngineCCsOnly: 'Model engines only',
    noResults: 'No matches',
    filterPlaceholder: 'Filter...',
    stepShort: {
      make: 'Make',
      model: 'Model',
      year: 'Year',
      engine_cc: 'Engine CC',
      category: 'Category',
      part: 'Part Type'
    },
    stepTitles: {
      make: 'Car Make',
      model: 'Model',
      year: 'Year',
      engine_cc: 'Engine CC',
      category: 'Category',
      part: 'Part Type'
    },
    engineCCRequiredTitle: 'Engine CC (Required for this part)'
  }
});

function getCopy(lang) {
  return COPY[lang === 'en' ? 'en' : 'ar'];
}

/**
 * Returns true when the selected part is affected by Engine Displacement (CC)
 * and therefore requires the buyer to specify an Engine CC.
 */
export function requiresConditionalEngineCCStep(selection = {}) {
  const partVal = String(selection?.part || '').trim();
  if (!partVal) return false;
  return isPartEngineCCSensitive(partVal, String(selection?.category || '').trim());
}

/**
 * Returns true when all required nested vehicle & part details have been selected
 * (including specific engine_cc whenever the chosen part is Engine-CC-sensitive).
 */
export function isNestedSearchComplete(selection = {}) {
  const hasCoreFive = Boolean(
    String(selection.make || '').trim()
    && String(selection.model || '').trim()
    && String(selection.year || '').trim()
    && String(selection.category || '').trim()
    && String(selection.part || '').trim()
  );
  if (!hasCoreFive) return false;
  if (requiresConditionalEngineCCStep(selection)) {
    const normCC = normalizeEngineCC(selection.engine_cc ?? selection.engineCC ?? '');
    return Boolean(normCC && normCC !== 'all');
  }
  return true;
}

/**
 * Builds a safe relative listing search URL for the selected vehicle & part details.
 */
export function buildNestedSearchUrl(selection = {}, action = '/listing_page') {
  const safeAction = (typeof action === 'string' && action.startsWith('/') && !action.startsWith('//'))
    ? action.split('?')[0]
    : '/listing_page';
  const params = new URLSearchParams();
  for (const key of NESTED_SEARCH_STEPS) {
    const val = String(selection[key] || '').trim();
    if (val) params.set(key, val);
  }
  const rawEngineCC = String(selection.engine_cc ?? selection.engineCC ?? '').trim();
  if (rawEngineCC && rawEngineCC !== 'all' && rawEngineCC !== '__show_all_cc__') {
    params.set('engine_cc', rawEngineCC);
  }
  const qs = params.toString();
  return qs ? `${safeAction}?${qs}` : safeAction;
}

/**
 * Formats localized display segments for the selected steps in order.
 */
export function formatNestedSearchSummary(selection = {}, lang = 'ar') {
  const activeLang = getActiveLanguage(lang);
  const segments = [];
  if (selection.make) {
    segments.push({ step: 'make', label: getMakeLabel(selection.make, activeLang) || selection.make });
  }
  if (selection.model) {
    segments.push({ step: 'model', label: getModelLabel(selection.make, selection.model, activeLang) || selection.model });
  }
  if (selection.year) {
    segments.push({ step: 'year', label: String(selection.year).trim() });
  }
  const rawEngineCC = String(selection.engine_cc ?? selection.engineCC ?? '').trim();
  if (rawEngineCC) {
    const normCC = normalizeEngineCC(rawEngineCC) || rawEngineCC;
    segments.push({
      step: 'engine_cc',
      label: formatEngineCCLabel(normCC, activeLang, { compact: normCC !== 'all' })
    });
  }
  if (selection.category) {
    const rawCat = String(selection.category).trim();
    const catRec = getCategoryRecord(rawCat);
    const label = activeLang === 'en'
      ? (catRec?.name_en || rawCat)
      : (/[\u0600-\u06FF]/.test(rawCat) ? rawCat : (catRec?.name_ar || rawCat));
    segments.push({ step: 'category', label });
  }
  if (selection.part) {
    const rawPart = String(selection.part).trim();
    const partRec = getPartRecord(rawPart, selection.category);
    const label = activeLang === 'en'
      ? (partRec?.name_en || rawPart)
      : (/[\u0600-\u06FF]/.test(rawPart) ? rawPart : (partRec?.name_ar || rawPart));
    segments.push({ step: 'part', label });
  }
  return segments;
}

/**
 * Computes a clamped vertical top offset for a cascading child flyout menu
 * so each submenu aligns naturally beside its hovered/selected parent row
 * without pushing deep levels off-screen.
 */
export function computeFlyoutTopOffset(parentTop = 0, rowOffsetTop = 0, scrollTop = 0, maxOffset = 120) {
  const raw = Math.round(Number(parentTop || 0) + Number(rowOffsetTop || 0) - Number(scrollTop || 0));
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(maxOffset, raw));
}

/**
 * Computes the document scrollY target that positions the filter trigger field
 * cleanly at the top of the viewport (just beneath any sticky/fixed header)
 * so the opened cascading dropdown is immediately visible without manual scrolling.
 */
export function computeTriggerTopScrollY({
  triggerTop = 0,
  currentScrollY = 0,
  stickyHeaderBottom = 0,
  gap = 10
} = {}) {
  const safeHeaderBottom = Math.max(0, Number(stickyHeaderBottom) || 0);
  const safeGap = Math.max(0, Number(gap) || 0);
  const rawTarget = (Number(currentScrollY) || 0) + (Number(triggerTop) || 0) - safeHeaderBottom - safeGap;
  if (!Number.isFinite(rawTarget)) return 0;
  return Math.max(0, Math.round(rawTarget));
}

/**
 * Pure helper returning option groups for any nested level (0=make, 1=model, 2=year, 3=category, 4=part).
 * Level 1 shows Egypt's popular makes compactly by default with an expandable toggle for all 61 brands
 * (typing any query immediately searches all 61 brands).
 */
export function getNestedOptionsForStep(
  stepKey,
  selection = {},
  rawQuery = '',
  lang = 'ar',
  { showAllMakes = false, showAllEngineCCs = false } = {}
) {
  const activeLang = getActiveLanguage(lang);
  const copy = getCopy(activeLang);
  const query = String(rawQuery || '').trim();
  const normQuery = normalizeVehicleSearchText(query);

  if (stepKey === 'make') {
    const { popular, others } = searchMakes(query, activeLang);
    const mapMake = (m) => ({
      value: m.slug,
      label: activeLang === 'en' ? m.en : m.ar,
      selected: m.slug === selection.make
    });
    const groups = [];
    if (popular.length > 0) {
      groups.push({ title: query ? '' : copy.popularBrands, items: popular.map(mapMake) });
    }
    const selectedInOthers = Boolean(selection.make && others.some(m => m.slug === selection.make));
    if (others.length > 0 && (query || showAllMakes || selectedInOthers)) {
      groups.push({ title: query ? '' : copy.allBrands, items: others.map(mapMake) });
    }
    return {
      groups,
      hiddenOthersCount: (!query && !showAllMakes && !selectedInOthers) ? others.length : 0,
      canCollapseMakes: Boolean(!query && showAllMakes && !selectedInOthers && others.length > 0)
    };
  }

  if (stepKey === 'model') {
    if (!selection.make) return { groups: [], hiddenOthersCount: 0, canCollapseMakes: false };
    const searchRes = searchModels(query, selection.make, activeLang, { limit: 120 });
    const rows = Array.isArray(searchRes?.results) ? searchRes.results : [];
    const items = rows.map(entry => {
      const m = entry?.model || entry;
      return {
        value: m.slug,
        label: activeLang === 'en' ? m.en : m.ar,
        selected: m.slug === selection.model
      };
    });
    return {
      groups: items.length > 0 ? [{ title: '', items }] : [],
      hiddenOthersCount: 0,
      canCollapseMakes: false
    };
  }

  if (stepKey === 'year') {
    if (!selection.model) return { groups: [], hiddenOthersCount: 0, canCollapseMakes: false };
    const years = getVehicleYears(VEHICLE_YEAR_MAX, VEHICLE_YEAR_MIN)
      .filter(yr => !query || yr.includes(query));
    return {
      groups: years.length > 0
        ? [{
          title: '',
          items: years.map(yr => ({
            value: yr,
            label: yr,
            isMono: true,
            selected: yr === selection.year
          }))
        }]
        : [],
      hiddenOthersCount: 0,
      canCollapseMakes: false
    };
  }

  if (stepKey === 'engine_cc') {
    if (!selection.year) return { groups: [], hiddenOthersCount: 0, canCollapseMakes: false };
    const requireSpecific = Boolean(arguments[4]?.requireSpecific);
    const modelOpts = getEngineCCOptionsForModel(selection.make, selection.model, { includeAllOption: !requireSpecific });
    const fullOpts = requireSpecific
      ? ENGINE_CC_OPTIONS.filter((opt) => opt.code !== 'all')
      : ENGINE_CC_OPTIONS;
    const isScoped = modelOpts.length < fullOpts.length;
    const activeSel = normalizeEngineCC(selection.engine_cc) || '';
    const selectedOutsideModel = Boolean(activeSel && activeSel !== 'all' && !modelOpts.some(o => o.code === activeSel));
    const useFull = Boolean(query || showAllEngineCCs || selectedOutsideModel || !isScoped);
    const sourceOpts = useFull ? fullOpts : modelOpts;

    const filtered = sourceOpts.filter((opt) => {
      if (!normQuery) return true;
      const haystack = normalizeVehicleSearchText(`${opt.code} ${opt.ar} ${opt.en}`);
      return haystack.includes(normQuery);
    });

    return {
      groups: filtered.length > 0
        ? [{
          title: '',
          items: filtered.map((opt) => ({
            value: opt.code,
            label: activeLang === 'en' ? opt.en : opt.ar,
            isMono: opt.code !== 'all' && opt.code !== 'hybrid' && opt.code !== 'ev',
            isLeaf: requireSpecific,
            selected: opt.code === activeSel
          }))
        }]
        : [],
      hiddenOthersCount: 0,
      canCollapseMakes: false,
      canExpandEngineCCs: Boolean(!query && isScoped && !showAllEngineCCs && !selectedOutsideModel),
      canCollapseEngineCCs: Boolean(!query && isScoped && showAllEngineCCs && !selectedOutsideModel)
    };
  }

  if (stepKey === 'category') {
    if (arguments[4]?.requireYearForCategory !== false && !selection.year) {
      return { groups: [], hiddenOthersCount: 0, canCollapseMakes: false };
    }
    const allCategories = [
      ...CATALOG_CATEGORIES,
      { id: 'other', name_ar: OTHER_CATEGORY_NAME, name_en: 'Other', aliases: ['أخرى', 'اخرى', 'other', 'غير ذلك'] }
    ];
    const cats = allCategories.filter((cat) => {
      if (!normQuery) return true;
      const haystack = [cat.name_ar, cat.name_en, ...(cat.aliases || [])]
        .map((t) => normalizeVehicleSearchText(t))
        .join(' ');
      return haystack.includes(normQuery);
    });
    return {
      groups: cats.length > 0
        ? [{
          title: '',
          items: cats.map((cat) => ({
            value: cat.name_ar,
            label: activeLang === 'en' ? cat.name_en : cat.name_ar,
            selected: cat.name_ar === selection.category
          }))
        }]
        : [],
      hiddenOthersCount: 0,
      canCollapseMakes: false
    };
  }

  if (stepKey === 'part') {
    if (!selection.category) return { groups: [], hiddenOthersCount: 0, canCollapseMakes: false };
    const conditionalCC = Boolean(arguments[4]?.conditionalEngineCC);
    const parts = getCategoryParts(selection.category, { includeOther: true }).filter((part) => {
      if (!normQuery) return true;
      const haystack = [part.name_ar, part.name_en, ...(part.search_aliases || [])]
        .map((t) => normalizeVehicleSearchText(t))
        .join(' ');
      return haystack.includes(normQuery);
    });
    return {
      groups: parts.length > 0
        ? [{
          title: '',
          items: parts.map((part) => ({
            value: part.name_ar,
            label: activeLang === 'en' ? part.name_en : part.name_ar,
            isLeaf: !(conditionalCC && part.requires_engine_cc),
            requiresEngineCC: Boolean(part.requires_engine_cc),
            selected: part.name_ar === selection.part
          }))
        }]
        : [],
      hiddenOthersCount: 0,
      canCollapseMakes: false
    };
  }

  return { groups: [], hiddenOthersCount: 0, canCollapseMakes: false };
}

export function getNestedOptionsForLevel(
  levelIndex,
  selection = {},
  rawQuery = '',
  lang = 'ar',
  options = {}
) {
  const stepKey = NESTED_SEARCH_STEPS[levelIndex];
  return getNestedOptionsForStep(stepKey, selection, rawQuery, lang, options);
}

/**
 * Mounts a single unified multi-level cascading flyout dropdown menu inside a search form.
 * - On desktop (lg+): hovering or clicking an option flies out its nested submenu card
 *   directly beside the parent card (Make -> Model -> Year -> Category -> Part Type).
 * - On mobile/tablet (< lg): smooth single-card drill-down with interactive breadcrumbs.
 * - Selecting the final level (Part Type) immediately redirects to matching listings
 *   with no Search CTA button required.
 */
export function mountNestedVehicleSearch(
  form,
  {
    rootEl = null,
    initial = {},
    steps = NESTED_SEARCH_STEPS,
    autoNavigate = true,
    conditionalEngineCC = true,
    bindFormSubmit = true,
    triggerIcon = 'search',
    panelAlign = 'start',
    onChange = null,
    onComplete = null,
    onClear = null,
    copyOverrides = null,
    alertWhenEmpty = false,
    idPrefix = 'nested-vehicle-search'
  } = {}
) {
  if (!form || typeof document === 'undefined') return null;

  const mountRoot = rootEl || form.querySelector('[data-nested-search-root]') || form;
  if (mountRoot.__nestedVehicleSearch) return mountRoot.__nestedVehicleSearch;
  if (!rootEl && form.__nestedVehicleSearch) return form.__nestedVehicleSearch;

  const activeSteps = Array.isArray(steps) && steps.length > 0
    ? steps.filter((s) => ALL_NESTED_SEARCH_STEPS.includes(s))
    : NESTED_SEARCH_STEPS;
  const baseSteps = activeSteps.length > 0 ? activeSteps : NESTED_SEARCH_STEPS;
  const requireYearForCategory = baseSteps.includes('year');
  const supportsConditionalEngineCC = Boolean(conditionalEngineCC)
    && baseSteps.includes('part')
    && !baseSteps.includes('engine_cc')
    && baseSteps.includes('year');
  const mountedSteps = supportsConditionalEngineCC ? [...baseSteps, 'engine_cc'] : baseSteps;

  function getLocalizedCopy(lang) {
    const base = getCopy(lang);
    const key = lang === 'en' ? 'en' : 'ar';
    const override = copyOverrides && copyOverrides[key];
    return override ? { ...base, ...override } : base;
  }

  const hintEl = form.closest('div')?.querySelector('[data-parts-search-hint]')
    || form.querySelector('[data-parts-search-hint]')
    || null;

  // Ensure hidden inputs exist for standard form GET compatibility
  const hiddenInputs = {};
  for (const key of mountedSteps) {
    let input = form.querySelector(`input[name="${key}"]`);
    if (!input) {
      input = document.createElement('input');
      input.type = 'hidden';
      input.name = key;
      form.appendChild(input);
    }
    hiddenInputs[key] = input;
  }

  const resolvedInitMake = initial.make ? resolveCanonicalMake(initial.make) : null;
  const resolvedInitModel = (resolvedInitMake && initial.model)
    ? resolveCanonicalModel(resolvedInitMake.slug, initial.model)
    : null;
  const initEngineCC = normalizeEngineCC(initial.engine_cc ?? initial.engineCC ?? '') || '';

  const state = {
    make: resolvedInitMake?.slug || String(initial.make || '').trim(),
    model: resolvedInitModel?.model?.slug || resolvedInitModel?.family?.slug || String(initial.model || '').trim(),
    year: String(initial.year || '').trim(),
    engine_cc: (baseSteps.includes('engine_cc') || supportsConditionalEngineCC) ? initEngineCC : '',
    category: baseSteps.includes('category') ? String(initial.category || '').trim() : '',
    part: baseSteps.includes('part') ? String(initial.part || '').trim() : '',
    isOpen: false,
    showAllMakes: false,
    showAllEngineCCs: false,
    mobileStepIndex: 0,
    queries: mountedSteps.map(() => ''),
    flyoutOffsets: mountedSteps.map(() => 0),
    redirecting: false,
    redirectTimer: null,
    hoverTimer: null
  };

  function getActiveSteps() {
    if (supportsConditionalEngineCC && requiresConditionalEngineCCStep(state)) {
      return mountedSteps;
    }
    return baseSteps;
  }

  function getSelectionSnapshot() {
    const out = {};
    for (const key of getActiveSteps()) {
      out[key] = state[key] || '';
    }
    return out;
  }

  function isSelectionComplete() {
    const curSteps = getActiveSteps();
    return curSteps.every((k) => {
      const val = String(state[k] || '').trim();
      if (!val) return false;
      if (k === 'engine_cc' && supportsConditionalEngineCC && requiresConditionalEngineCCStep(state)) {
        return val !== 'all';
      }
      return true;
    });
  }

  function getSelectedCount() {
    return getActiveSteps().filter(k => Boolean(state[k])).length;
  }

  function getFirstIncompleteStepIndex() {
    const curSteps = getActiveSteps();
    for (let i = 0; i < curSteps.length; i += 1) {
      if (!state[curSteps[i]]) return i;
    }
    return curSteps.length - 1;
  }

  function getVisibleDesktopDepth() {
    const curSteps = getActiveSteps();
    let depth = 1;
    for (let i = 0; i < curSteps.length - 1; i += 1) {
      if (!state[curSteps[i]]) break;
      depth = i + 2;
    }
    return Math.min(depth, curSteps.length);
  }

  function syncHiddenInputs() {
    const curSteps = getActiveSteps();
    for (const key of mountedSteps) {
      if (!curSteps.includes(key)) {
        hiddenInputs[key].value = '';
        continue;
      }
      if (key === 'engine_cc') {
        hiddenInputs[key].value = state.engine_cc === 'all' ? '' : (state.engine_cc || '');
      } else {
        hiddenInputs[key].value = state[key] || '';
      }
    }
  }

  function clearFromStep(stepIndex) {
    for (let i = stepIndex; i < mountedSteps.length; i += 1) {
      const k = mountedSteps[i];
      state[k] = '';
      if (k === 'engine_cc') state.showAllEngineCCs = false;
      state.queries[i] = '';
      state.flyoutOffsets[i] = 0;
    }
    syncHiddenInputs();
  }

  function cancelHoverTimer() {
    if (state.hoverTimer !== null) {
      clearTimeout(state.hoverTimer);
      state.hoverTimer = null;
    }
  }

  function cancelRedirect() {
    if (state.redirectTimer !== null) {
      clearTimeout(state.redirectTimer);
      state.redirectTimer = null;
    }
    state.redirecting = false;
  }

  // Build root DOM
  mountRoot.innerHTML = '';
  mountRoot.className = 'w-full';
  mountRoot.removeAttribute?.('data-loading-select');

  const wrapper = document.createElement('div');
  wrapper.className = 'relative w-full';
  wrapper.setAttribute('data-nested-search-widget', '');
  wrapper.setAttribute('data-preserve-language', '');

  // Clean single-line dropdown trigger (entire shell is tappable with zero dead zones)
  const triggerShell = document.createElement('div');
  triggerShell.setAttribute('data-nested-trigger-shell', '');
  triggerShell.className = 'relative w-full cursor-pointer touch-manipulation select-none';

  const floatingLabel = document.createElement('span');
  floatingLabel.setAttribute('data-nested-floating-label', '');
  floatingLabel.className = 'sr-only';

  const triggerBox = document.createElement('div');
  triggerBox.setAttribute('data-nested-trigger-box', '');
  triggerBox.className = [
    'w-full min-h-[56px] rounded-xl border-2 border-slate-900/20 bg-surface-container-lowest shadow-sm touch-manipulation',
    'hover:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-600/30 focus-within:border-emerald-700',
    'transition-colors duration-150 flex items-center gap-1 pe-1.5 cursor-pointer'
  ].join(' ');

  const triggerBtn = document.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.id = `${idPrefix}-trigger`;
  triggerBtn.setAttribute('data-nested-search-trigger', '');
  triggerBtn.setAttribute('aria-haspopup', 'menu');
  triggerBtn.setAttribute('aria-expanded', 'false');
  triggerBtn.setAttribute('aria-controls', `${idPrefix}-panel`);
  triggerBtn.className = 'flex-1 min-w-0 min-h-[52px] ps-3.5 pe-2 py-2.5 flex items-center justify-between gap-2.5 text-start cursor-pointer touch-manipulation focus:outline-none';

  const triggerSearchIcon = document.createElement('span');
  triggerSearchIcon.className = 'material-symbols-outlined text-[20px] text-emerald-700 shrink-0 pointer-events-none';
  triggerSearchIcon.setAttribute('aria-hidden', 'true');
  triggerSearchIcon.textContent = triggerIcon || 'search';

  const triggerSummary = document.createElement('div');
  triggerSummary.setAttribute('data-nested-trigger-summary', '');
  triggerSummary.className = 'min-w-0 flex-1 overflow-hidden flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm sm:text-[15px]';

  const stepCountEl = document.createElement('span');
  stepCountEl.setAttribute('data-nested-step-count', '');
  stepCountEl.className = 'hidden text-xs font-semibold text-on-surface-variant tabular-nums whitespace-nowrap shrink-0';

  triggerBtn.append(triggerSearchIcon, triggerSummary, stepCountEl);

  // Separate clear button in normal flex flow (never overlaps step counter or caret)
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.setAttribute('data-nested-clear-btn', '');
  clearBtn.className = 'hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors shrink-0 cursor-pointer touch-manipulation';
  clearBtn.innerHTML = '<span class="material-symbols-outlined text-[17px]" aria-hidden="true">close</span>';

  const caretBtn = document.createElement('button');
  caretBtn.type = 'button';
  caretBtn.tabIndex = -1;
  caretBtn.setAttribute('aria-hidden', 'true');
  caretBtn.setAttribute('data-nested-caret-btn', '');
  caretBtn.className = 'inline-flex items-center justify-center w-8 h-8 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors shrink-0 cursor-pointer touch-manipulation';

  const caretIcon = document.createElement('span');
  caretIcon.className = 'material-symbols-outlined text-[20px] transition-transform duration-150 shrink-0';
  caretIcon.setAttribute('aria-hidden', 'true');
  caretIcon.textContent = 'arrow_drop_down';

  caretBtn.appendChild(caretIcon);
  triggerBox.append(triggerBtn, clearBtn, caretBtn);
  triggerShell.append(floatingLabel, triggerBox);

  // Unified Cascading Flyout Dropdown Container
  const panel = document.createElement('div');
  panel.id = `${idPrefix}-panel`;
  panel.setAttribute('data-nested-search-panel', '');
  const desktopAlignClass = panelAlign === 'end' ? 'lg:end-0 lg:start-auto' : 'lg:start-0';
  panel.className = `hidden absolute start-0 ${desktopAlignClass} top-full mt-2 z-50 w-full lg:w-max lg:min-w-full lg:max-w-[calc(100vw-2rem)]`;

  // Desktop Multi-Level Floating Cascading Flyout Menus
  const desktopCascader = document.createElement('div');
  desktopCascader.setAttribute('data-nested-cascader-desktop', '');
  desktopCascader.className = 'hidden lg:flex items-start gap-2 w-max max-w-full overflow-x-auto pb-1';

  // Pre-build stable floating column elements so typing or hovering never blurs/resets sibling columns
  const desktopColumns = mountedSteps.map((stepKey, levelIndex) => {
    const col = document.createElement('div');
    col.setAttribute('data-nested-level', String(levelIndex));
    col.setAttribute('data-nested-step', stepKey);
    col.setAttribute('role', 'menu');
    col.className = [
      'hidden flex-col rounded-xl border border-outline-variant bg-surface-container-lowest shadow-lg overflow-hidden shrink-0 transition-opacity duration-150',
      COLUMN_WIDTH_BY_STEP[stepKey] || 'w-[184px]'
    ].join(' ');

    const colHeader = document.createElement('div');
    colHeader.setAttribute('data-col-header', '');
    colHeader.className = 'px-3 py-2 border-b border-surface-container bg-surface-container-low/70 text-[11px] font-bold text-on-surface-variant flex items-center justify-between gap-1.5';

    const filterBox = document.createElement('div');
    filterBox.className = 'px-2 py-1.5 border-b border-surface-container bg-surface-container-lowest';

    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.autocomplete = 'off';
    filterInput.autocorrect = 'off';
    filterInput.spellcheck = false;
    filterInput.setAttribute('data-nested-col-filter', String(levelIndex));
    filterInput.className = 'w-full min-h-[32px] px-2.5 py-1 rounded-lg border border-outline-variant/80 bg-surface-container-low text-xs text-on-surface placeholder:text-outline focus:bg-surface-container-lowest focus:border-emerald-700 focus:ring-1 focus:ring-emerald-600/30 focus:outline-none';

    filterBox.appendChild(filterInput);

    const listEl = document.createElement('div');
    listEl.setAttribute('data-col-list', '');
    listEl.className = 'max-h-64 overflow-y-auto p-1.5 space-y-0.5';

    col.append(colHeader, filterBox, listEl);
    desktopCascader.appendChild(col);

    filterInput.addEventListener('input', () => {
      state.queries[levelIndex] = filterInput.value;
      renderDesktopColumnList(levelIndex, getActiveLanguage());
    });

    filterInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu();
        triggerBtn.focus();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const firstOpt = listEl.querySelector('[data-nested-pick]');
        firstOpt?.click();
      }
    });

    return { col, colHeader, filterInput, listEl };
  });

  // Mobile / Tablet Single-Card Drill-Down View (< lg)
  const mobileCascader = document.createElement('div');
  mobileCascader.setAttribute('data-nested-cascader-mobile', '');
  mobileCascader.className = 'lg:hidden w-full rounded-xl border border-outline-variant bg-surface-container-lowest shadow-xl overflow-hidden';

  const mobileBreadcrumbs = document.createElement('div');
  mobileBreadcrumbs.setAttribute('data-nested-breadcrumbs', '');
  mobileBreadcrumbs.className = 'flex items-center gap-1 overflow-x-auto px-3 py-2 bg-surface-container-low border-b border-outline-variant/80 text-xs';

  const mobileSearchBar = document.createElement('div');
  mobileSearchBar.className = 'flex items-center gap-2 px-3 py-2 border-b border-surface-container';

  const mobileBackBtn = document.createElement('button');
  mobileBackBtn.type = 'button';
  mobileBackBtn.setAttribute('data-nested-back-btn', '');
  mobileBackBtn.className = 'hidden inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-bold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors shrink-0 whitespace-nowrap cursor-pointer';

  const mobileFilterInput = document.createElement('input');
  mobileFilterInput.type = 'search';
  mobileFilterInput.autocomplete = 'off';
  mobileFilterInput.autocorrect = 'off';
  mobileFilterInput.spellcheck = false;
  mobileFilterInput.setAttribute('data-nested-filter-input', '');
  mobileFilterInput.className = 'flex-1 min-w-0 min-h-[42px] px-3 py-2 rounded-lg border border-outline-variant bg-surface-container-low text-base text-on-surface placeholder:text-outline focus:bg-surface-container-lowest focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 focus:outline-none';

  mobileSearchBar.append(mobileBackBtn, mobileFilterInput);

  const mobileListEl = document.createElement('div');
  mobileListEl.setAttribute('data-nested-mobile-list', '');
  mobileListEl.className = 'max-h-[min(56dvh,380px)] overflow-y-auto p-2 space-y-1';

  mobileCascader.append(mobileBreadcrumbs, mobileSearchBar, mobileListEl);
  panel.append(desktopCascader, mobileCascader);
  wrapper.append(triggerShell, panel);
  mountRoot.appendChild(wrapper);

  function getStepTitle(levelIndex, lang) {
    const copy = getLocalizedCopy(lang);
    const stepKey = mountedSteps[levelIndex];
    if (stepKey === 'engine_cc' && supportsConditionalEngineCC) {
      return `${levelIndex + 1}. ${copy.engineCCRequiredTitle}`;
    }
    const base = copy.stepTitles[stepKey] || copy.stepShort[stepKey] || stepKey;
    return `${levelIndex + 1}. ${base}`;
  }

  function renderOptionRowsHtml(result, levelIndex, lang) {
    const copy = getLocalizedCopy(lang);
    const curSteps = getActiveSteps();
    const stepKey = mountedSteps[levelIndex];
    const defaultIsLeaf = levelIndex === curSteps.length - 1;
    const arrowIcon = lang === 'en' ? 'chevron_right' : 'chevron_left';
    const leafIcon = autoNavigate ? 'search' : 'check';
    const groups = result?.groups || [];

    if (groups.length === 0) {
      return `<p class="px-3 py-5 text-center text-xs text-on-surface-variant">${escapeHtml(copy.noResults)}</p>`;
    }

    let html = groups.map(group => {
      const groupHeader = group.title
        ? `<div class="px-2.5 pt-1.5 pb-1 text-[10px] font-bold text-on-surface-variant/80 tracking-wide">${escapeHtml(group.title)}</div>`
        : '';
      const rows = group.items.map(item => {
        const isLeaf = typeof item.isLeaf === 'boolean' ? item.isLeaf : defaultIsLeaf;
        const dotClass = item.selected
          ? 'bg-emerald-600 ring-2 ring-emerald-600/25'
          : 'bg-outline-variant/80 group-hover/opt:bg-emerald-500/70';
        const rowClass = item.selected
          ? 'bg-emerald-50 text-emerald-950 font-bold'
          : 'text-on-surface hover:bg-surface-container-low';
        const trailing = isLeaf
          ? `<span class="material-symbols-outlined text-[15px] mt-0.5 shrink-0 ${item.selected ? 'text-emerald-700' : 'text-emerald-700/70 opacity-0 group-hover/opt:opacity-100 transition-opacity'}" aria-hidden="true">${leafIcon}</span>`
          : `<span class="material-symbols-outlined text-[16px] mt-0.5 shrink-0 ${item.selected ? 'text-emerald-700' : 'text-outline group-hover/opt:text-on-surface-variant'}" aria-hidden="true">${arrowIcon}</span>`;

        return `
          <button
            type="button"
            role="menuitemradio"
            aria-checked="${item.selected ? 'true' : 'false'}"
            data-nested-pick="${stepKey}"
            data-nested-level-idx="${levelIndex}"
            data-value="${escapeHtml(item.value)}"
            title="${escapeHtml(item.label)}"
            class="group/opt w-full min-h-[36px] px-2.5 py-2 rounded-lg flex items-start justify-between gap-2 text-start transition-colors duration-100 cursor-pointer ${rowClass}"
          >
            <span class="flex items-start gap-2 ${item.isMono ? 'shrink-0' : 'min-w-0 flex-1'}">
              <span data-opt-dot class="w-2.5 h-2.5 mt-1.5 rounded-full shrink-0 transition-colors ${dotClass}" aria-hidden="true"></span>
              <span ${item.isMono ? 'dir="ltr"' : ''} class="text-xs sm:text-[13px] leading-snug ${item.isMono ? 'font-mono tabular-nums font-bold whitespace-nowrap' : 'font-semibold whitespace-normal break-words'}">${escapeHtml(item.label)}</span>
            </span>
            ${trailing}
          </button>
        `;
      }).join('');
      return `${groupHeader}<div class="space-y-0.5">${rows}</div>`;
    }).join('');

    if (stepKey === 'make' && result.hiddenOthersCount > 0) {
      html += `
        <button type="button" data-nested-toggle-all-makes="expand" class="mt-1.5 w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-dashed border-outline-variant text-xs font-bold text-emerald-800 hover:bg-emerald-50/70 transition-colors flex items-center justify-center gap-1 cursor-pointer">
          <span class="material-symbols-outlined text-[15px]" aria-hidden="true">expand_more</span>
          <span>${escapeHtml(copy.showMoreBrands(result.hiddenOthersCount))}</span>
        </button>
      `;
    } else if (stepKey === 'make' && result.canCollapseMakes) {
      html += `
        <button type="button" data-nested-toggle-all-makes="collapse" class="mt-1.5 w-full min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold text-on-surface-variant hover:bg-surface-container-low transition-colors flex items-center justify-center gap-1 cursor-pointer">
          <span class="material-symbols-outlined text-[15px]" aria-hidden="true">expand_less</span>
          <span>${escapeHtml(copy.showPopularOnly)}</span>
        </button>
      `;
    } else if (stepKey === 'engine_cc' && result.canExpandEngineCCs) {
      html += `
        <button type="button" data-nested-toggle-all-cc="expand" class="mt-1.5 w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-dashed border-outline-variant text-xs font-bold text-emerald-800 hover:bg-emerald-50/70 transition-colors flex items-center justify-center gap-1 cursor-pointer">
          <span class="material-symbols-outlined text-[15px]" aria-hidden="true">expand_more</span>
          <span>${escapeHtml(copy.showAllEngineCCs)}</span>
        </button>
      `;
    } else if (stepKey === 'engine_cc' && result.canCollapseEngineCCs) {
      html += `
        <button type="button" data-nested-toggle-all-cc="collapse" class="mt-1.5 w-full min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold text-on-surface-variant hover:bg-surface-container-low transition-colors flex items-center justify-center gap-1 cursor-pointer">
          <span class="material-symbols-outlined text-[15px]" aria-hidden="true">expand_less</span>
          <span>${escapeHtml(copy.showModelEngineCCsOnly)}</span>
        </button>
      `;
    }

    return html;
  }

  function renderDesktopColumnList(levelIndex, lang) {
    const colObj = desktopColumns[levelIndex];
    if (!colObj) return;
    const stepKey = mountedSteps[levelIndex];
    const result = getNestedOptionsForStep(stepKey, state, state.queries[levelIndex], lang, {
      showAllMakes: state.showAllMakes,
      showAllEngineCCs: state.showAllEngineCCs,
      requireYearForCategory,
      conditionalEngineCC: supportsConditionalEngineCC,
      requireSpecific: stepKey === 'engine_cc' && supportsConditionalEngineCC
    });
    colObj.listEl.innerHTML = renderOptionRowsHtml(result, levelIndex, lang);
  }

  /**
   * Updates active selection highlight in-place on an existing desktop column
   * without replacing innerHTML (prevents scroll reset & pointer jitter while hovering).
   */
  function syncDesktopColumnSelectionInPlace(levelIndex) {
    const colObj = desktopColumns[levelIndex];
    if (!colObj) return;
    const stepKey = mountedSteps[levelIndex];
    const selectedVal = state[stepKey];

    colObj.listEl.querySelectorAll('[data-nested-pick]').forEach(btn => {
      const isSelected = btn.getAttribute('data-value') === selectedVal;
      btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
      btn.classList.toggle('bg-emerald-50', isSelected);
      btn.classList.toggle('text-emerald-950', isSelected);
      btn.classList.toggle('font-bold', isSelected);
      btn.classList.toggle('text-on-surface', !isSelected);
      btn.classList.toggle('hover:bg-surface-container-low', !isSelected);
      const dot = btn.querySelector('[data-opt-dot]');
      if (dot) {
        dot.classList.toggle('bg-emerald-600', isSelected);
        dot.classList.toggle('ring-2', isSelected);
        dot.classList.toggle('ring-emerald-600/25', isSelected);
        dot.classList.toggle('bg-outline-variant/80', !isSelected);
      }
    });
  }

  function renderDesktopCascader({ startRenderFrom = 0 } = {}) {
    const lang = getActiveLanguage();
    const copy = getLocalizedCopy(lang);
    const curSteps = getActiveSteps();
    const depth = getVisibleDesktopDepth();

    for (let i = 0; i < mountedSteps.length; i += 1) {
      const colObj = desktopColumns[i];
      const visible = i < curSteps.length && i < depth;

      colObj.col.classList.toggle('hidden', !visible);
      colObj.col.classList.toggle('flex', visible);

      if (!visible) continue;

      colObj.col.style.marginTop = `${i === 0 ? 0 : (state.flyoutOffsets[i] || 0)}px`;
      colObj.colHeader.textContent = getStepTitle(i, lang);
      colObj.filterInput.placeholder = copy.filterPlaceholder;
      if (colObj.filterInput.value !== state.queries[i]) {
        colObj.filterInput.value = state.queries[i];
      }

      if (i >= startRenderFrom || colObj.listEl.childElementCount === 0) {
        renderDesktopColumnList(i, lang);
        colObj.listEl.scrollTop = 0;
      } else {
        syncDesktopColumnSelectionInPlace(i);
      }
    }
  }

  function renderMobileCascader() {
    const lang = getActiveLanguage();
    const copy = getLocalizedCopy(lang);
    const curSteps = getActiveSteps();
    const stepIndex = Math.min(state.mobileStepIndex, curSteps.length - 1);
    state.mobileStepIndex = stepIndex;
    const stepKey = curSteps[stepIndex];
    const chevronChar = lang === 'en' ? '›' : '‹';

    mobileBreadcrumbs.innerHTML = curSteps.map((k, idx) => {
      const val = state[k];
      const isCurrent = idx === stepIndex;
      const canClick = idx === 0 || Boolean(state[curSteps[idx - 1]]);
      let label = copy.stepShort[k];
      if (val) {
        if (k === 'make') label = getMakeLabel(val, lang) || val;
        else if (k === 'model') label = getModelLabel(state.make, val, lang) || val;
        else if (k === 'engine_cc') label = formatEngineCCLabel(val, lang, { compact: val !== 'all' });
        else if (k === 'category') {
          const catRec = getCategoryRecord(val);
          label = lang === 'en'
            ? (catRec?.name_en || val)
            : (/[\u0600-\u06FF]/.test(val) ? val : (catRec?.name_ar || val));
        } else if (k === 'part') {
          const partRec = getPartRecord(val, state.category);
          label = lang === 'en'
            ? (partRec?.name_en || val)
            : (/[\u0600-\u06FF]/.test(val) ? val : (partRec?.name_ar || val));
        } else label = val;
      }
      const sep = idx > 0 ? `<span class="text-outline px-0.5 select-none" aria-hidden="true">${chevronChar}</span>` : '';
      const cls = isCurrent
        ? 'text-emerald-800 font-bold border-b-2 border-emerald-700 bg-emerald-50/70'
        : val
          ? 'text-on-surface font-semibold hover:bg-surface-container cursor-pointer'
          : canClick
            ? 'text-on-surface-variant font-medium hover:bg-surface-container cursor-pointer'
            : 'text-outline opacity-60 cursor-not-allowed';
      return `${sep}<button type="button" data-nested-step-btn="${idx}" ${canClick ? '' : 'disabled'} class="inline-flex items-center gap-1 min-h-[34px] px-2 py-1 rounded-md whitespace-nowrap shrink-0 ${cls}">${escapeHtml(label)}</button>`;
    }).join('');

    if (stepIndex > 0) {
      const prevKey = curSteps[stepIndex - 1];
      const backArrow = lang === 'en' ? 'arrow_back' : 'arrow_forward';
      mobileBackBtn.classList.remove('hidden');
      mobileBackBtn.innerHTML = `<span class="material-symbols-outlined text-[16px]" aria-hidden="true">${backArrow}</span><span>${escapeHtml(copy.stepShort[prevKey])}</span>`;
    } else {
      mobileBackBtn.classList.add('hidden');
      mobileBackBtn.innerHTML = '';
    }

    mobileFilterInput.placeholder = `${getStepTitle(stepIndex, lang)} — ${copy.filterPlaceholder}`;
    if (mobileFilterInput.value !== state.queries[stepIndex]) {
      mobileFilterInput.value = state.queries[stepIndex];
    }

    const result = getNestedOptionsForStep(stepKey, state, state.queries[stepIndex], lang, {
      showAllMakes: state.showAllMakes,
      showAllEngineCCs: state.showAllEngineCCs,
      requireYearForCategory,
      conditionalEngineCC: supportsConditionalEngineCC,
      requireSpecific: stepKey === 'engine_cc' && supportsConditionalEngineCC
    });
    mobileListEl.innerHTML = renderOptionRowsHtml(result, stepIndex, lang);
  }

  function renderTriggerAndHint() {
    const lang = getActiveLanguage();
    const copy = getLocalizedCopy(lang);
    const isRtl = lang !== 'en';
    const segments = formatNestedSearchSummary(getSelectionSnapshot(), lang);
    const count = segments.length;

    floatingLabel.textContent = copy.floatingLabel;
    triggerBtn.setAttribute('aria-expanded', state.isOpen ? 'true' : 'false');
    caretIcon.style.transform = state.isOpen ? 'rotate(180deg)' : '';
    const isEmptyAlert = Boolean(alertWhenEmpty && count === 0 && !state.redirecting);
    const isActiveNormal = !isEmptyAlert && (state.isOpen || state.redirecting);
    triggerBox.classList.toggle('border-red-500', isEmptyAlert);
    triggerBox.classList.toggle('ring-2', isEmptyAlert);
    triggerBox.classList.toggle('ring-red-500/20', isEmptyAlert);
    triggerBox.classList.toggle('hover:border-red-600', isEmptyAlert);
    triggerBox.classList.toggle('focus-within:border-red-600', isEmptyAlert);
    triggerBox.classList.toggle('focus-within:ring-red-500/30', isEmptyAlert);
    triggerBox.classList.toggle('border-slate-900/20', !isEmptyAlert && !isActiveNormal);
    triggerBox.classList.toggle('border-emerald-700', isActiveNormal);
    triggerBox.classList.toggle('hover:border-emerald-700', !isEmptyAlert);
    triggerBox.classList.toggle('focus-within:border-emerald-700', !isEmptyAlert);
    triggerBox.classList.toggle('focus-within:ring-emerald-600/30', !isEmptyAlert);
    triggerSearchIcon.classList.toggle('text-red-600', isEmptyAlert);
    triggerSearchIcon.classList.toggle('text-emerald-700', !isEmptyAlert);
    floatingLabel.classList.toggle('text-emerald-800', isActiveNormal);

    clearBtn.classList.toggle('hidden', count === 0 || state.redirecting);
    clearBtn.setAttribute('aria-label', copy.clearSelection);
    clearBtn.title = copy.clearSelection;

    const setSummaryHtml = (nextHtml) => {
      if (triggerSummary.innerHTML !== nextHtml) {
        triggerSummary.innerHTML = nextHtml;
      }
    };

    if (hintEl) {
      hintEl.textContent = '';
      hintEl.classList.add('hidden');
    }

    if (state.redirecting) {
      setSummaryHtml(`<span class="inline-flex items-center gap-2 font-bold text-emerald-800"><span class="material-symbols-outlined text-[18px] animate-spin" aria-hidden="true">progress_activity</span><span>${escapeHtml(copy.redirecting)}</span></span>`);
      stepCountEl.classList.add('hidden');
      return;
    }

    if (count === 0) {
      setSummaryHtml(`<span class="block truncate text-on-surface-variant font-medium leading-snug">${escapeHtml(copy.triggerPlaceholder)}</span>`);
      stepCountEl.classList.add('hidden');
    } else {
      const sepChar = isRtl ? '‹' : '›';
      const segHtml = segments.map((seg, idx) => {
        const sep = idx > 0 ? `<span class="text-outline font-normal" aria-hidden="true">${sepChar}</span>` : '';
        return `${sep}<span class="font-bold text-on-surface">${escapeHtml(seg.label)}</span>`;
      }).join('');
      const curSteps = getActiveSteps();
      const nextPrompt = count < curSteps.length
        ? `<span class="text-outline font-normal" aria-hidden="true">${sepChar}</span><span class="text-emerald-700 font-semibold">${escapeHtml(copy.stepShort[curSteps[count]])}...</span>`
        : '';
      setSummaryHtml(`${segHtml}${nextPrompt}`);
      stepCountEl.textContent = `${count}/${curSteps.length}`;
      stepCountEl.classList.remove('hidden');
    }
  }

  const desktopMediaQuery = (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
    ? window.matchMedia('(min-width: 1024px)')
    : null;
  function isDesktopViewport() {
    return desktopMediaQuery ? desktopMediaQuery.matches : true;
  }

  let lastRenderedLang = '';
  let desktopPrewarmed = false;
  let mobilePrewarmed = false;

  function renderPanel({ startRenderFrom = 0, force = false } = {}) {
    panel.classList.toggle('hidden', !state.isOpen);
    if (!state.isOpen) return;
    const lang = getActiveLanguage();
    const langChanged = lang !== lastRenderedLang;
    lastRenderedLang = lang;

    if (isDesktopViewport()) {
      if (force || langChanged || !desktopPrewarmed || startRenderFrom > 0 || getSelectedCount() > 0) {
        renderDesktopCascader({ startRenderFrom: (force || langChanged || !desktopPrewarmed) ? 0 : startRenderFrom });
        desktopPrewarmed = true;
      }
    } else {
      if (force || langChanged || !mobilePrewarmed || getSelectedCount() > 0 || state.queries[state.mobileStepIndex]) {
        renderMobileCascader();
        mobilePrewarmed = true;
      }
    }
  }

  function getStickyHeaderBottom() {
    if (typeof document === 'undefined' || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
      return 0;
    }
    const header = document.querySelector('header');
    if (!header || typeof header.getBoundingClientRect !== 'function') return 0;
    const pos = window.getComputedStyle(header).position;
    if (pos !== 'sticky' && pos !== 'fixed') return 0;
    const rect = header.getBoundingClientRect();
    if (rect.top <= 4 && rect.bottom > 0 && rect.bottom < 160) {
      return rect.bottom;
    }
    return 0;
  }

  function scrollTriggerToTop() {
    if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
    if (typeof triggerShell.getBoundingClientRect !== 'function') return;
    const rect = triggerShell.getBoundingClientRect();
    const stickyBottom = getStickyHeaderBottom();
    const desiredViewportTop = stickyBottom + 10;
    if (Math.abs(rect.top - desiredViewportTop) <= 12) return;
    const targetTop = computeTriggerTopScrollY({
      triggerTop: rect.top,
      currentScrollY: window.scrollY ?? window.pageYOffset ?? 0,
      stickyHeaderBottom: stickyBottom,
      gap: 10
    });
    window.scrollTo({ top: targetTop, behavior: 'smooth' });
  }

  function openMenu() {
    if (state.redirecting) return;
    state.isOpen = true;
    state.mobileStepIndex = getFirstIncompleteStepIndex();
    renderTriggerAndHint();
    renderPanel({ startRenderFrom: 0 });
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        if (state.isOpen) scrollTriggerToTop();
      });
    }
  }

  function closeMenu() {
    cancelHoverTimer();
    if (!state.isOpen) return;
    state.isOpen = false;
    renderTriggerAndHint();
    renderPanel();
  }

  function toggleMenu() {
    if (state.isOpen) closeMenu();
    else openMenu();
  }

  function triggerAutoNavigate() {
    if (!isSelectionComplete()) return;
    cancelHoverTimer();
    cancelRedirect();
    state.redirecting = true;
    state.isOpen = false;
    syncHiddenInputs();
    renderTriggerAndHint();
    renderPanel();

    const companionEngineCC = String(form.elements?.engine_cc?.value || '').trim();
    const resolvedEngineCC = state.engine_cc || companionEngineCC;
    const targetUrl = buildNestedSearchUrl(
      { ...state, engine_cc: resolvedEngineCC },
      form.getAttribute('action') || '/listing_page'
    );
    state.redirectTimer = setTimeout(() => {
      state.redirectTimer = null;
      if (!isSelectionComplete()) {
        cancelRedirect();
        renderTriggerAndHint();
        return;
      }
      window.location.assign(targetUrl);
    }, 60);
  }

  function activateLevelOption(levelIndex, value, { sourceRowEl = null, fromHover = false } = {}) {
    const stepKey = mountedSteps[levelIndex];
    if (!stepKey) return;
    const cleanVal = String(value || '').trim();
    if (!cleanVal) return;

    const changed = state[stepKey] !== cleanVal;
    state[stepKey] = cleanVal;

    // Clear dependent downstream selections whenever a parent level changes
    if (changed && levelIndex < mountedSteps.length - 1) {
      clearFromStep(levelIndex + 1);
      state[stepKey] = cleanVal;
    }

    const curSteps = getActiveSteps();
    const isFinalStep = levelIndex >= curSteps.length - 1;

    // Align the next cascading flyout column vertically beside the active parent row
    if (!isFinalStep) {
      const colObj = desktopColumns[levelIndex];
      const parentTop = levelIndex === 0 ? 0 : (state.flyoutOffsets[levelIndex] || 0);
      if (sourceRowEl && colObj && colObj.listEl.contains(sourceRowEl)) {
        const rowTopWithinList = sourceRowEl.offsetTop - colObj.listEl.scrollTop;
        state.flyoutOffsets[levelIndex + 1] = computeFlyoutTopOffset(
          parentTop,
          Math.max(0, rowTopWithinList),
          0
        );
      } else if (changed) {
        state.flyoutOffsets[levelIndex + 1] = Math.min(120, parentTop + 24);
      }
    }

    syncHiddenInputs();
    if (typeof onChange === 'function') {
      onChange(getSelectionSnapshot(), { stepKey, levelIndex, fromHover });
    }

    if (isFinalStep) {
      if (!fromHover) {
        if (typeof onComplete === 'function') {
          closeMenu();
          onComplete(getSelectionSnapshot());
        } else if (autoNavigate) {
          triggerAutoNavigate();
        } else {
          closeMenu();
        }
      }
      return;
    }

    if (!fromHover) {
      state.mobileStepIndex = Math.min(levelIndex + 1, curSteps.length - 1);
    }

    renderTriggerAndHint();
    if (isDesktopViewport()) {
      renderDesktopCascader({ startRenderFrom: levelIndex + 1 });
      desktopPrewarmed = true;
    } else if (!fromHover) {
      renderMobileCascader();
      mobilePrewarmed = true;
      mobileListEl.scrollTop = 0;
    }
  }

  // Track click/pointer events originating inside the widget so re-rendering innerHTML
  // during a tap/click never tricks the document outside-click listener into closing the menu.
  const handledInsideClickEvents = new WeakSet();
  wrapper.addEventListener('click', (e) => {
    handledInsideClickEvents.add(e);
  });

  // Zero-dead-zone instant touch + click handling across the ENTIRE trigger field
  // (floating label, border, placeholder text, empty space, step count, and caret).
  let activeTouchTap = null;
  let lastTouchToggleAt = -Infinity;
  let suppressOutsideUntil = 0;

  function isClearTarget(target) {
    return Boolean(target && typeof target.closest === 'function' && target.closest('[data-nested-clear-btn]'));
  }

  triggerShell.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    if (isClearTarget(e.target)) {
      activeTouchTap = null;
      return;
    }
    activeTouchTap = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY
    };
  }, { passive: true });

  triggerShell.addEventListener('pointercancel', () => {
    activeTouchTap = null;
  }, { passive: true });

  triggerShell.addEventListener('pointerup', (e) => {
    if (!activeTouchTap || e.pointerId !== activeTouchTap.pointerId) return;
    const dx = e.clientX - activeTouchTap.x;
    const dy = e.clientY - activeTouchTap.y;
    activeTouchTap = null;
    if (Math.hypot(dx, dy) > 14 || isClearTarget(e.target)) return;

    const now = performance.now();
    lastTouchToggleAt = now;
    suppressOutsideUntil = now + 450;
    toggleMenu();
  });

  triggerShell.addEventListener('click', (e) => {
    if (isClearTarget(e.target)) return;
    // Ignore the trailing synthetic click fired after our instant touch pointerup toggle
    if (performance.now() - lastTouchToggleAt < 450) return;
    toggleMenu();
  });

  clearBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    cancelHoverTimer();
    cancelRedirect();
    clearFromStep(0);
    state.mobileStepIndex = 0;
    desktopPrewarmed = false;
    mobilePrewarmed = false;
    renderTriggerAndHint();
    if (state.isOpen) renderPanel({ startRenderFrom: 0, force: true });
    if (typeof onClear === 'function') {
      onClear();
    }
  });

  // Desktop hover-to-cascade + click-to-select across floating columns
  desktopCascader.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const btn = e.target.closest('[data-nested-pick]');
    if (!btn) return;
    const levelIdx = Number(btn.getAttribute('data-nested-level-idx'));
    const val = btn.getAttribute('data-value') || '';
    const stepKey = mountedSteps[levelIdx];
    if (!Number.isInteger(levelIdx) || !stepKey || !val) return;
    const isConditionalPartHover = stepKey === 'part' && supportsConditionalEngineCC && isPartEngineCCSensitive(val, state.category);
    const curSteps = getActiveSteps();
    if (!isConditionalPartHover && levelIdx >= curSteps.length - 1) return;
    if (state[stepKey] === val) return;

    cancelHoverTimer();
    state.hoverTimer = setTimeout(() => {
      state.hoverTimer = null;
      activateLevelOption(levelIdx, val, { sourceRowEl: btn, fromHover: true });
    }, 35);
  });

  desktopCascader.addEventListener('pointerleave', () => {
    cancelHoverTimer();
  });

  desktopCascader.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-nested-toggle-all-makes]');
    if (toggleBtn) {
      e.stopPropagation();
      state.showAllMakes = toggleBtn.getAttribute('data-nested-toggle-all-makes') === 'expand';
      renderDesktopColumnList(0, getActiveLanguage());
      return;
    }
    const toggleCCBtn = e.target.closest('[data-nested-toggle-all-cc]');
    if (toggleCCBtn) {
      e.stopPropagation();
      state.showAllEngineCCs = toggleCCBtn.getAttribute('data-nested-toggle-all-cc') === 'expand';
      const ccLevelIdx = mountedSteps.indexOf('engine_cc');
      if (ccLevelIdx >= 0) renderDesktopColumnList(ccLevelIdx, getActiveLanguage());
      return;
    }
    const btn = e.target.closest('[data-nested-pick]');
    if (!btn) return;
    cancelHoverTimer();
    const levelIdx = Number(btn.getAttribute('data-nested-level-idx'));
    const val = btn.getAttribute('data-value') || '';
    if (Number.isInteger(levelIdx) && val) {
      activateLevelOption(levelIdx, val, { sourceRowEl: btn, fromHover: false });
    }
  });

  // Mobile drill-down events
  mobileBreadcrumbs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-nested-step-btn]');
    if (!btn || btn.disabled) return;
    const idx = Number(btn.getAttribute('data-nested-step-btn'));
    if (!Number.isInteger(idx)) return;
    state.mobileStepIndex = idx;
    renderMobileCascader();
  });

  mobileBackBtn.addEventListener('click', () => {
    if (state.mobileStepIndex > 0) {
      state.mobileStepIndex -= 1;
      renderMobileCascader();
    }
  });

  mobileFilterInput.addEventListener('input', () => {
    const curSteps = getActiveSteps();
    const activeKey = curSteps[state.mobileStepIndex];
    state.queries[state.mobileStepIndex] = mobileFilterInput.value;
    const result = getNestedOptionsForStep(
      activeKey,
      state,
      state.queries[state.mobileStepIndex],
      getActiveLanguage(),
      {
        showAllMakes: state.showAllMakes,
        showAllEngineCCs: state.showAllEngineCCs,
        requireYearForCategory,
        conditionalEngineCC: supportsConditionalEngineCC,
        requireSpecific: activeKey === 'engine_cc' && supportsConditionalEngineCC
      }
    );
    mobileListEl.innerHTML = renderOptionRowsHtml(result, state.mobileStepIndex, getActiveLanguage());
  });

  mobileFilterInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
      triggerBtn.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      mobileListEl.querySelector('[data-nested-pick]')?.click();
    }
  });

  mobileListEl.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-nested-toggle-all-makes]');
    if (toggleBtn) {
      e.stopPropagation();
      state.showAllMakes = toggleBtn.getAttribute('data-nested-toggle-all-makes') === 'expand';
      renderMobileCascader();
      return;
    }
    const toggleCCBtn = e.target.closest('[data-nested-toggle-all-cc]');
    if (toggleCCBtn) {
      e.stopPropagation();
      state.showAllEngineCCs = toggleCCBtn.getAttribute('data-nested-toggle-all-cc') === 'expand';
      renderMobileCascader();
      return;
    }
    const btn = e.target.closest('[data-nested-pick]');
    if (!btn) return;
    const levelIdx = Number(btn.getAttribute('data-nested-level-idx'));
    const val = btn.getAttribute('data-value') || '';
    if (Number.isInteger(levelIdx) && val) {
      activateLevelOption(levelIdx, val, { fromHover: false });
    }
  });

  document.addEventListener('click', (e) => {
    if (!state.isOpen) return;
    if (performance.now() < suppressOutsideUntil) return;
    if (handledInsideClickEvents.has(e)) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (wrapper.contains(e.target) || path.includes(wrapper)) return;
    closeMenu();
  });

  if (desktopMediaQuery && typeof desktopMediaQuery.addEventListener === 'function') {
    desktopMediaQuery.addEventListener('change', () => {
      if (state.isOpen) renderPanel({ startRenderFrom: 0, force: true });
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.isOpen) {
      closeMenu();
      triggerBtn.focus();
    }
  });

  if (bindFormSubmit) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      syncHiddenInputs();
      const companionEngineCC = String(form.elements?.engine_cc?.value || '').trim();
      const resolvedEngineCC = state.engine_cc || companionEngineCC;
      if (supportsConditionalEngineCC && requiresConditionalEngineCCStep(state) && (!resolvedEngineCC || resolvedEngineCC === 'all')) {
        state.mobileStepIndex = mountedSteps.indexOf('engine_cc');
        openMenu();
        return;
      }
      if (typeof onComplete === 'function') {
        closeMenu();
        onComplete({ ...getSelectionSnapshot(), engineCC: resolvedEngineCC, engine_cc: resolvedEngineCC });
      } else if (!autoNavigate) {
        closeMenu();
      } else if (getSelectedCount() > 0 || (resolvedEngineCC && resolvedEngineCC !== 'all')) {
        window.location.assign(
          buildNestedSearchUrl({ ...state, engine_cc: resolvedEngineCC }, form.getAttribute('action') || '/listing_page')
        );
      } else {
        openMenu();
      }
    });
  }

  window.addEventListener('pageshow', () => {
    cancelRedirect();
    renderTriggerAndHint();
  });

  window.addEventListener('seller-language-changed', () => {
    desktopPrewarmed = false;
    mobilePrewarmed = false;
    renderTriggerAndHint();
    if (state.isOpen) renderPanel({ startRenderFrom: 0, force: true });
  });

  function setState(next = {}) {
    cancelHoverTimer();
    cancelRedirect();
    const resolvedMake = next.make ? resolveCanonicalMake(next.make) : null;
    const nextMake = resolvedMake?.slug || String(next.make || '').trim();
    const resolvedModel = (nextMake && next.model)
      ? resolveCanonicalModel(nextMake, next.model)
      : null;
    const nextModel = resolvedModel?.model?.slug || resolvedModel?.family?.slug || String(next.model || '').trim();

    state.make = baseSteps.includes('make') ? nextMake : '';
    state.model = (baseSteps.includes('model') && state.make) ? nextModel : '';
    state.year = baseSteps.includes('year') ? String(next.year || '').trim() : '';
    const nextEngineCC = normalizeEngineCC(next.engine_cc ?? next.engineCC ?? '') || '';
    state.engine_cc = (baseSteps.includes('engine_cc') || supportsConditionalEngineCC) ? nextEngineCC : '';
    state.showAllEngineCCs = false;
    state.category = baseSteps.includes('category') ? String(next.category || '').trim() : '';
    state.part = baseSteps.includes('part') ? String(next.part || '').trim() : '';
    state.queries = mountedSteps.map(() => '');
    state.flyoutOffsets = mountedSteps.map(() => 0);
    state.mobileStepIndex = getFirstIncompleteStepIndex();
    desktopPrewarmed = false;
    mobilePrewarmed = false;
    syncHiddenInputs();
    renderTriggerAndHint();
    if (state.isOpen) {
      renderPanel({ startRenderFrom: 0, force: true });
    }
  }

  syncHiddenInputs();
  renderTriggerAndHint();

  // Pre-warm Level 1 catalog & active layout immediately after mount so first tap opens in <1ms
  queueMicrotask(() => {
    try {
      lastRenderedLang = getActiveLanguage();
      if (isDesktopViewport()) {
        renderDesktopCascader({ startRenderFrom: 0 });
        desktopPrewarmed = true;
      } else {
        renderMobileCascader();
        mobilePrewarmed = true;
      }
    } catch {
      // Non-fatal: will render on first open
    }
  });

  const api = {
    open: openMenu,
    close: closeMenu,
    getState: () => ({ ...state }),
    getValues: () => getSelectionSnapshot(),
    setState,
    setRedirecting: (flag) => {
      if (flag) {
        cancelHoverTimer();
        cancelRedirect();
        state.redirecting = true;
        state.isOpen = false;
        renderTriggerAndHint();
        renderPanel();
      } else {
        cancelRedirect();
        renderTriggerAndHint();
      }
    },
    focusTrigger: () => triggerBtn.focus({ preventScroll: true })
  };
  mountRoot.__nestedVehicleSearch = api;
  if (!form.__nestedVehicleSearch) {
    form.__nestedVehicleSearch = api;
  }
  return api;
}
