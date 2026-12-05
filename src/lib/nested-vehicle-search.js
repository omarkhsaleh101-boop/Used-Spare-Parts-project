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
  getCategoryParts,
  getCategoryRecord,
  getPartRecord
} from '../../product-categories.js';
import { escapeHtml } from '../../html-utils.js';

export const NESTED_SEARCH_STEPS = Object.freeze(['make', 'model', 'year', 'category', 'part']);

const COLUMN_WIDTH_CLASSES = Object.freeze([
  'w-[172px]',
  'w-[196px]',
  'w-[144px]',
  'w-[228px]',
  'w-[248px]'
]);

const COPY = Object.freeze({
  ar: {
    floatingLabel: 'فلتر العربية والقطعة',
    triggerPlaceholder: 'اختر الماركة، الموديل، السنة، التصنيف ونوع القطعة...',
    redirecting: 'اكتملت المواصفات · جارٍ فتح القطع المطابقة...',
    hintIdle: '',
    hintProgress: () => '',
    hintRedirecting: '',
    clearSelection: 'مسح الاختيار',
    popularBrands: 'الأكثر بحثاً',
    allBrands: 'باقي الماركات',
    showMoreBrands: (count) => `عرض باقي الماركات (+${count})`,
    showPopularOnly: 'الأكثر بحثاً فقط',
    noResults: 'لا توجد نتائج',
    filterPlaceholder: 'بحث...',
    stepShort: {
      make: 'الماركة',
      model: 'الموديل',
      year: 'السنة',
      category: 'التصنيف',
      part: 'نوع القطعة'
    },
    stepTitles: {
      make: '1. ماركة السيارة',
      model: '2. الموديل',
      year: '3. سنة الصنع',
      category: '4. تصنيف القطعة',
      part: '5. نوع القطعة'
    }
  },
  en: {
    floatingLabel: 'Vehicle & Part Filter',
    triggerPlaceholder: 'Select Make, Model, Year, Category & Part Type...',
    redirecting: 'All details selected · Opening matching parts...',
    hintIdle: '',
    hintProgress: () => '',
    hintRedirecting: '',
    clearSelection: 'Clear selection',
    popularBrands: 'Popular',
    allBrands: 'More Brands',
    showMoreBrands: (count) => `Show all brands (+${count})`,
    showPopularOnly: 'Popular only',
    noResults: 'No matches',
    filterPlaceholder: 'Filter...',
    stepShort: {
      make: 'Make',
      model: 'Model',
      year: 'Year',
      category: 'Category',
      part: 'Part Type'
    },
    stepTitles: {
      make: '1. Car Make',
      model: '2. Model',
      year: '3. Year',
      category: '4. Category',
      part: '5. Part Type'
    }
  }
});

function getCopy(lang) {
  return COPY[lang === 'en' ? 'en' : 'ar'];
}

/**
 * Returns true when all 5 nested vehicle & part details have been selected.
 */
export function isNestedSearchComplete(selection = {}) {
  return Boolean(
    String(selection.make || '').trim()
    && String(selection.model || '').trim()
    && String(selection.year || '').trim()
    && String(selection.category || '').trim()
    && String(selection.part || '').trim()
  );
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
 * Pure helper returning option groups for any nested level (0=make, 1=model, 2=year, 3=category, 4=part).
 * Level 1 shows Egypt's popular makes compactly by default with an expandable toggle for all 61 brands
 * (typing any query immediately searches all 61 brands).
 */
export function getNestedOptionsForLevel(
  levelIndex,
  selection = {},
  rawQuery = '',
  lang = 'ar',
  { showAllMakes = false } = {}
) {
  const activeLang = getActiveLanguage(lang);
  const copy = getCopy(activeLang);
  const query = String(rawQuery || '').trim();
  const normQuery = normalizeVehicleSearchText(query);
  const stepKey = NESTED_SEARCH_STEPS[levelIndex];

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

  if (stepKey === 'category') {
    if (!selection.year) return { groups: [], hiddenOthersCount: 0, canCollapseMakes: false };
    const cats = CATALOG_CATEGORIES.filter((cat) => {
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
    const parts = getCategoryParts(selection.category).filter((part) => {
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
            isLeaf: true,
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

/**
 * Mounts a single unified multi-level cascading flyout dropdown menu inside a search form.
 * - On desktop (lg+): hovering or clicking an option flies out its nested submenu card
 *   directly beside the parent card (Make -> Model -> Year -> Category -> Part Type).
 * - On mobile/tablet (< lg): smooth single-card drill-down with interactive breadcrumbs.
 * - Selecting the final level (Part Type) immediately redirects to matching listings
 *   with no Search CTA button required.
 */
export function mountNestedVehicleSearch(form, { initial = {} } = {}) {
  if (!form || typeof document === 'undefined') return null;
  if (form.__nestedVehicleSearch) return form.__nestedVehicleSearch;

  const mountRoot = form.querySelector('[data-nested-search-root]') || form;
  const hintEl = form.closest('div')?.querySelector('[data-parts-search-hint]')
    || form.querySelector('[data-parts-search-hint]')
    || null;

  // Ensure hidden inputs exist for standard form GET compatibility
  const hiddenInputs = {};
  for (const key of NESTED_SEARCH_STEPS) {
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

  const state = {
    make: resolvedInitMake?.slug || String(initial.make || '').trim(),
    model: resolvedInitModel?.model?.slug || resolvedInitModel?.family?.slug || String(initial.model || '').trim(),
    year: String(initial.year || '').trim(),
    category: String(initial.category || '').trim(),
    part: String(initial.part || '').trim(),
    isOpen: false,
    showAllMakes: false,
    mobileStepIndex: 0,
    queries: ['', '', '', '', ''],
    flyoutOffsets: [0, 0, 0, 0, 0],
    redirecting: false,
    redirectTimer: null,
    hoverTimer: null
  };

  function getSelectedCount() {
    return NESTED_SEARCH_STEPS.filter(k => Boolean(state[k])).length;
  }

  function getFirstIncompleteStepIndex() {
    for (let i = 0; i < NESTED_SEARCH_STEPS.length; i += 1) {
      if (!state[NESTED_SEARCH_STEPS[i]]) return i;
    }
    return NESTED_SEARCH_STEPS.length - 1;
  }

  function getVisibleDesktopDepth() {
    if (!state.make) return 1;
    if (!state.model) return 2;
    if (!state.year) return 3;
    if (!state.category) return 4;
    return 5;
  }

  function syncHiddenInputs() {
    for (const key of NESTED_SEARCH_STEPS) {
      hiddenInputs[key].value = state[key] || '';
    }
  }

  function clearFromStep(stepIndex) {
    for (let i = stepIndex; i < NESTED_SEARCH_STEPS.length; i += 1) {
      state[NESTED_SEARCH_STEPS[i]] = '';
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

  const wrapper = document.createElement('div');
  wrapper.className = 'relative w-full';
  wrapper.setAttribute('data-nested-search-widget', '');
  wrapper.setAttribute('data-preserve-language', '');

  // Outlined floating-label single dropdown trigger (entire shell is tappable with zero dead zones)
  const triggerShell = document.createElement('div');
  triggerShell.setAttribute('data-nested-trigger-shell', '');
  triggerShell.className = 'relative w-full pt-2 cursor-pointer touch-manipulation select-none';

  const floatingLabel = document.createElement('span');
  floatingLabel.setAttribute('data-nested-floating-label', '');
  floatingLabel.className = 'pointer-events-none absolute top-0 start-3.5 z-10 px-1.5 bg-surface-container-lowest text-[11px] font-bold text-emerald-800 leading-none';

  const triggerBox = document.createElement('div');
  triggerBox.setAttribute('data-nested-trigger-box', '');
  triggerBox.className = [
    'w-full min-h-[58px] rounded-xl border-2 border-slate-900/20 bg-surface-container-lowest shadow-sm touch-manipulation',
    'hover:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-600/30 focus-within:border-emerald-700',
    'transition-colors duration-150 flex items-center gap-1 pe-1.5 cursor-pointer'
  ].join(' ');

  const triggerBtn = document.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.id = 'nested-vehicle-search-trigger';
  triggerBtn.setAttribute('data-nested-search-trigger', '');
  triggerBtn.setAttribute('aria-haspopup', 'menu');
  triggerBtn.setAttribute('aria-expanded', 'false');
  triggerBtn.setAttribute('aria-controls', 'nested-vehicle-search-panel');
  triggerBtn.className = 'flex-1 min-w-0 min-h-[54px] ps-3.5 pe-2 py-2.5 flex items-center justify-between gap-2.5 text-start cursor-pointer touch-manipulation focus:outline-none';

  const triggerSearchIcon = document.createElement('span');
  triggerSearchIcon.className = 'material-symbols-outlined text-[20px] text-emerald-700 shrink-0 pointer-events-none';
  triggerSearchIcon.setAttribute('aria-hidden', 'true');
  triggerSearchIcon.textContent = 'search';

  const triggerSummary = document.createElement('div');
  triggerSummary.setAttribute('data-nested-trigger-summary', '');
  triggerSummary.className = 'min-w-0 flex-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm sm:text-[15px]';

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
  panel.id = 'nested-vehicle-search-panel';
  panel.setAttribute('data-nested-search-panel', '');
  panel.className = 'hidden absolute start-0 top-full mt-2 z-50 w-full';

  // Desktop Multi-Level Floating Cascading Flyout Menus (Level 1 -> 2 -> 3 -> 4 -> 5)
  const desktopCascader = document.createElement('div');
  desktopCascader.setAttribute('data-nested-cascader-desktop', '');
  desktopCascader.className = 'hidden lg:flex items-start gap-2 w-max max-w-full overflow-x-auto pb-1';

  // Pre-build 5 stable floating column elements so typing or hovering never blurs/resets sibling columns
  const desktopColumns = NESTED_SEARCH_STEPS.map((stepKey, levelIndex) => {
    const col = document.createElement('div');
    col.setAttribute('data-nested-level', String(levelIndex));
    col.setAttribute('data-nested-step', stepKey);
    col.setAttribute('role', 'menu');
    col.className = [
      'hidden flex-col rounded-xl border border-outline-variant bg-surface-container-lowest shadow-lg overflow-hidden shrink-0 transition-opacity duration-150',
      COLUMN_WIDTH_CLASSES[levelIndex]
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
  mobileListEl.className = 'max-h-72 overflow-y-auto p-2 space-y-1';

  mobileCascader.append(mobileBreadcrumbs, mobileSearchBar, mobileListEl);
  panel.append(desktopCascader, mobileCascader);
  wrapper.append(triggerShell, panel);
  mountRoot.appendChild(wrapper);

  function renderOptionRowsHtml(result, levelIndex, lang) {
    const copy = getCopy(lang);
    const stepKey = NESTED_SEARCH_STEPS[levelIndex];
    const isLeaf = levelIndex === NESTED_SEARCH_STEPS.length - 1;
    const arrowIcon = lang === 'en' ? 'chevron_right' : 'chevron_left';
    const groups = result?.groups || [];

    if (groups.length === 0) {
      return `<p class="px-3 py-5 text-center text-xs text-on-surface-variant">${escapeHtml(copy.noResults)}</p>`;
    }

    let html = groups.map(group => {
      const groupHeader = group.title
        ? `<div class="px-2.5 pt-1.5 pb-1 text-[10px] font-bold text-on-surface-variant/80 tracking-wide">${escapeHtml(group.title)}</div>`
        : '';
      const rows = group.items.map(item => {
        const dotClass = item.selected
          ? 'bg-emerald-600 ring-2 ring-emerald-600/25'
          : 'bg-outline-variant/80 group-hover/opt:bg-emerald-500/70';
        const rowClass = item.selected
          ? 'bg-emerald-50 text-emerald-950 font-bold'
          : 'text-on-surface hover:bg-surface-container-low';
        const trailing = isLeaf
          ? `<span class="material-symbols-outlined text-[15px] mt-0.5 shrink-0 ${item.selected ? 'text-emerald-700' : 'text-emerald-700/70 opacity-0 group-hover/opt:opacity-100 transition-opacity'}" aria-hidden="true">search</span>`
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
    }

    return html;
  }

  function renderDesktopColumnList(levelIndex, lang) {
    const colObj = desktopColumns[levelIndex];
    if (!colObj) return;
    const result = getNestedOptionsForLevel(levelIndex, state, state.queries[levelIndex], lang, {
      showAllMakes: state.showAllMakes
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
    const stepKey = NESTED_SEARCH_STEPS[levelIndex];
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
    const copy = getCopy(lang);
    const depth = getVisibleDesktopDepth();

    for (let i = 0; i < NESTED_SEARCH_STEPS.length; i += 1) {
      const colObj = desktopColumns[i];
      const stepKey = NESTED_SEARCH_STEPS[i];
      const visible = i < depth;

      colObj.col.classList.toggle('hidden', !visible);
      colObj.col.classList.toggle('flex', visible);

      if (!visible) continue;

      colObj.col.style.marginTop = `${i === 0 ? 0 : (state.flyoutOffsets[i] || 0)}px`;
      colObj.colHeader.textContent = copy.stepTitles[stepKey];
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
    const copy = getCopy(lang);
    const stepIndex = state.mobileStepIndex;
    const stepKey = NESTED_SEARCH_STEPS[stepIndex];
    const chevronChar = lang === 'en' ? '›' : '‹';

    mobileBreadcrumbs.innerHTML = NESTED_SEARCH_STEPS.map((k, idx) => {
      const val = state[k];
      const isCurrent = idx === stepIndex;
      const canClick = idx === 0 || Boolean(state[NESTED_SEARCH_STEPS[idx - 1]]);
      let label = copy.stepShort[k];
      if (val) {
        if (k === 'make') label = getMakeLabel(val, lang) || val;
        else if (k === 'model') label = getModelLabel(state.make, val, lang) || val;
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
      const prevKey = NESTED_SEARCH_STEPS[stepIndex - 1];
      const backArrow = lang === 'en' ? 'arrow_back' : 'arrow_forward';
      mobileBackBtn.classList.remove('hidden');
      mobileBackBtn.innerHTML = `<span class="material-symbols-outlined text-[16px]" aria-hidden="true">${backArrow}</span><span>${escapeHtml(copy.stepShort[prevKey])}</span>`;
    } else {
      mobileBackBtn.classList.add('hidden');
      mobileBackBtn.innerHTML = '';
    }

    mobileFilterInput.placeholder = `${copy.stepTitles[stepKey]} — ${copy.filterPlaceholder}`;
    if (mobileFilterInput.value !== state.queries[stepIndex]) {
      mobileFilterInput.value = state.queries[stepIndex];
    }

    const result = getNestedOptionsForLevel(stepIndex, state, state.queries[stepIndex], lang, {
      showAllMakes: state.showAllMakes
    });
    mobileListEl.innerHTML = renderOptionRowsHtml(result, stepIndex, lang);
  }

  function renderTriggerAndHint() {
    const lang = getActiveLanguage();
    const copy = getCopy(lang);
    const isRtl = lang !== 'en';
    const segments = formatNestedSearchSummary(state, lang);
    const count = segments.length;

    floatingLabel.textContent = copy.floatingLabel;
    triggerBtn.setAttribute('aria-expanded', state.isOpen ? 'true' : 'false');
    caretIcon.style.transform = state.isOpen ? 'rotate(180deg)' : '';
    triggerBox.classList.toggle('border-emerald-700', state.isOpen || state.redirecting);
    floatingLabel.classList.toggle('text-emerald-800', state.isOpen || state.redirecting);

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
      setSummaryHtml(`<span class="text-on-surface-variant font-medium leading-snug">${escapeHtml(copy.triggerPlaceholder)}</span>`);
      stepCountEl.classList.add('hidden');
    } else {
      const sepChar = isRtl ? '‹' : '›';
      const segHtml = segments.map((seg, idx) => {
        const sep = idx > 0 ? `<span class="text-outline font-normal" aria-hidden="true">${sepChar}</span>` : '';
        return `${sep}<span class="font-bold text-on-surface">${escapeHtml(seg.label)}</span>`;
      }).join('');
      const nextPrompt = count < NESTED_SEARCH_STEPS.length
        ? `<span class="text-outline font-normal" aria-hidden="true">${sepChar}</span><span class="text-emerald-700 font-semibold">${escapeHtml(copy.stepShort[NESTED_SEARCH_STEPS[count]])}...</span>`
        : '';
      setSummaryHtml(`${segHtml}${nextPrompt}`);
      stepCountEl.textContent = `${count}/5`;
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

  function openMenu() {
    if (state.redirecting) return;
    state.isOpen = true;
    state.mobileStepIndex = getFirstIncompleteStepIndex();
    renderTriggerAndHint();
    renderPanel({ startRenderFrom: 0 });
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
    if (!isNestedSearchComplete(state)) return;
    cancelHoverTimer();
    cancelRedirect();
    state.redirecting = true;
    state.isOpen = false;
    syncHiddenInputs();
    renderTriggerAndHint();
    renderPanel();

    const targetUrl = buildNestedSearchUrl(state, form.getAttribute('action') || '/listing_page');
    state.redirectTimer = setTimeout(() => {
      state.redirectTimer = null;
      if (!isNestedSearchComplete(state)) {
        cancelRedirect();
        renderTriggerAndHint();
        return;
      }
      window.location.assign(targetUrl);
    }, 60);
  }

  function activateLevelOption(levelIndex, value, { sourceRowEl = null, fromHover = false } = {}) {
    const stepKey = NESTED_SEARCH_STEPS[levelIndex];
    if (!stepKey) return;
    const cleanVal = String(value || '').trim();
    if (!cleanVal) return;

    const changed = state[stepKey] !== cleanVal;
    state[stepKey] = cleanVal;

    // Clear dependent downstream selections whenever a parent level changes
    if (changed) {
      if (stepKey === 'make') {
        clearFromStep(1);
        state.make = cleanVal;
      } else if (stepKey === 'model') {
        clearFromStep(2);
        state.model = cleanVal;
      } else if (stepKey === 'year') {
        clearFromStep(3);
        state.year = cleanVal;
      } else if (stepKey === 'category') {
        clearFromStep(4);
        state.category = cleanVal;
      }
    }

    // Align the next cascading flyout column vertically beside the active parent row
    if (levelIndex < NESTED_SEARCH_STEPS.length - 1) {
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

    if (levelIndex === NESTED_SEARCH_STEPS.length - 1) {
      if (!fromHover) {
        triggerAutoNavigate();
      }
      return;
    }

    if (!fromHover) {
      state.mobileStepIndex = Math.min(levelIndex + 1, NESTED_SEARCH_STEPS.length - 1);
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
  let lastTouchToggleAt = 0;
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
  });

  // Desktop hover-to-cascade + click-to-select across all 5 floating columns
  desktopCascader.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const btn = e.target.closest('[data-nested-pick]');
    if (!btn) return;
    const levelIdx = Number(btn.getAttribute('data-nested-level-idx'));
    const val = btn.getAttribute('data-value') || '';
    if (!Number.isInteger(levelIdx) || levelIdx >= NESTED_SEARCH_STEPS.length - 1 || !val) return;
    if (state[NESTED_SEARCH_STEPS[levelIdx]] === val) return;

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
    state.queries[state.mobileStepIndex] = mobileFilterInput.value;
    const result = getNestedOptionsForLevel(state.mobileStepIndex, state, state.queries[state.mobileStepIndex], getActiveLanguage(), {
      showAllMakes: state.showAllMakes
    });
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

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    syncHiddenInputs();
    if (getSelectedCount() > 0) {
      window.location.assign(buildNestedSearchUrl(state, form.getAttribute('action') || '/listing_page'));
    } else {
      openMenu();
    }
  });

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
    getState: () => ({ ...state })
  };
  form.__nestedVehicleSearch = api;
  return api;
}
