import {
  VEHICLE_YEAR_MAX,
  VEHICLE_YEAR_MIN,
  findNormalizedMatchRange,
  getActiveLanguage,
  getMakeLabel,
  getModelLabel,
  getModelsForMake,
  getVehicleYears,
  resolveCanonicalMake,
  resolveCanonicalModel,
  searchMakes,
  searchModels
} from './vehicle-catalog.js';
import { escapeHtml } from '../../shared/lib/html-utils.js';

let comboboxIdCounter = 0;

const COPY = Object.freeze({
  ar: {
    makePlaceholder: 'ابحث عن الماركة (تويوتا، نيسان، كيا...)',
    makeFilterPlaceholder: 'كل الماركات — ابحث...',
    modelPlaceholder: 'ابحث عن الموديل (كورولا، صني، سيراتو...)',
    modelFilterPlaceholder: 'كل الموديلات — ابحث...',
    allMakes: 'كل الماركات',
    allModels: 'كل الموديلات',
    allYears: 'كل السنوات',
    selectYear: 'اختر السنة',
    popularHeader: 'الأكثر بحثاً في مصر',
    allBrandsHeader: 'كل الماركات',
    modelFirstHeader: 'ابحث بأي موديل (سيتم تحديد الماركة تلقائياً)',
    modelsOfPrefix: 'موديلات',
    noResults: 'لا توجد نتائج مطابقة',
    clearSelection: 'مسح الاختيار',
    toggleMenu: 'فتح القائمة'
  },
  en: {
    makePlaceholder: 'Search make (Toyota, Nissan, Kia...)',
    makeFilterPlaceholder: 'All Makes — Search...',
    modelPlaceholder: 'Search model (Corolla, Sunny, Cerato...)',
    modelFilterPlaceholder: 'All Models — Search...',
    allMakes: 'All Makes',
    allModels: 'All Models',
    allYears: 'All Years',
    selectYear: 'Select Year',
    popularHeader: 'Popular in Egypt',
    allBrandsHeader: 'All Brands',
    modelFirstHeader: 'Search any model (Make auto-fills)',
    modelsOfPrefix: 'Models of',
    noResults: 'No matching vehicles found',
    clearSelection: 'Clear selection',
    toggleMenu: 'Toggle dropdown'
  }
});

function getCopy(lang) {
  return COPY[lang === 'en' ? 'en' : 'ar'];
}

/**
 * Highlights a normalized substring match inside `text` safely using HTML escaping.
 */
export function highlightVehicleMatchHtml(text, query) {
  const source = String(text ?? '');
  if (!source) return '';
  const range = findNormalizedMatchRange(source, query);
  if (!range || range.end <= range.start) {
    return escapeHtml(source);
  }
  const before = escapeHtml(source.slice(0, range.start));
  const hit = escapeHtml(source.slice(range.start, range.end));
  const after = escapeHtml(source.slice(range.end));
  return `${before}<mark class="bg-amber-200/80 text-on-surface rounded-sm px-0.5 font-extrabold">${hit}</mark>${after}`;
}

/**
 * Populates a native `<select>` for Year dynamically from 2027 down to 1980.
 */
export function populateVehicleYearSelect(selectEl, {
  allowAll = true,
  selectedValue = '',
  maxYear = VEHICLE_YEAR_MAX,
  minYear = VEHICLE_YEAR_MIN,
  lang
} = {}) {
  if (!selectEl) return;
  const activeLang = getActiveLanguage(lang);
  const copy = getCopy(activeLang);
  const currentVal = selectedValue !== undefined && selectedValue !== null
    ? String(selectedValue).trim()
    : String(selectEl.value || '').trim();
  const normalizedVal = currentVal.toLowerCase() === 'all' ? '' : currentVal;

  const placeholderLabel = allowAll ? copy.allYears : copy.selectYear;
  const years = getVehicleYears(maxYear, minYear);

  selectEl.disabled = false;
  selectEl.innerHTML = `<option value="">${escapeHtml(placeholderLabel)}</option>${years
    .map(yr => `<option value="${yr}">${yr}</option>`)
    .join('')}`;

  if (normalizedVal && years.includes(normalizedVal)) {
    selectEl.value = normalizedVal;
  } else {
    selectEl.value = '';
  }
}

/**
 * Mounts an accessible, bilingual, mobile-friendly searchable vehicle combobox.
 *
 * Replaces a target `<select>` (or mounts inside a container element) while preserving
 * a hidden `<input>` with the original `id` and `name` so standard form submission,
 * `form.elements`, and `openSelectDropdown(...)` continue working seamlessly.
 */
export function mountVehicleCombobox(targetEl, options = {}) {
  if (!targetEl || typeof document === 'undefined') return null;

  // Avoid double-mounting on the same target
  if (targetEl.__vehicleCombobox) {
    return targetEl.__vehicleCombobox;
  }

  const {
    type = 'make', // 'make' | 'model'
    allowAll = true,
    required = false,
    initialValue = '',
    initialMakeSlug = '',
    variant = 'default', // 'default' | 'compact' | 'light'
    placeholder = '',
    ariaLabel = '',
    onSelect = null,
    onAutoSelectMake = null
  } = options;

  comboboxIdCounter += 1;
  const uid = `vcb-${type}-${comboboxIdCounter}`;
  const listboxId = `${uid}-listbox`;

  const isSelectOrInput = targetEl.tagName === 'SELECT' || targetEl.tagName === 'INPUT';
  const originalId = targetEl.id || `${uid}-value`;
  const originalName = targetEl.getAttribute('name') || type;
  const originalRequired = required || targetEl.hasAttribute('required');
  const originalAriaLabel = ariaLabel || targetEl.getAttribute('aria-label') || '';
  const startingValue = initialValue || (isSelectOrInput ? targetEl.value : '') || '';

  // Create hidden value input that preserves original id/name for form submission & scripts
  const hiddenInput = document.createElement('input');
  hiddenInput.type = 'hidden';
  hiddenInput.id = originalId;
  if (originalName) hiddenInput.name = originalName;
  hiddenInput.value = '';

  // Root wrapper
  const root = document.createElement('div');
  root.className = 'vehicle-combobox relative w-full';
  root.setAttribute('data-vehicle-combobox', type);
  root.setAttribute('data-preserve-language', '');

  const isCompact = variant === 'compact';
  const isLight = variant === 'light';

  const boxClasses = isCompact
    ? 'flex items-center gap-1 w-full min-h-[44px] bg-white border border-outline-variant rounded-lg px-2.5 transition-colors focus-within:border-primary focus-within:ring-1 focus-within:ring-primary'
    : isLight
      ? 'flex items-center gap-1.5 w-full min-h-[48px] bg-white border border-outline-variant rounded-lg px-3 transition-colors focus-within:border-primary focus-within:ring-1 focus-within:ring-primary'
      : 'flex items-center gap-1.5 w-full min-h-[48px] bg-surface-container-low border border-outline-variant rounded-lg px-3 transition-colors focus-within:bg-surface-container-lowest focus-within:border-primary focus-within:ring-1 focus-within:ring-primary';

  const controlBox = document.createElement('div');
  controlBox.className = boxClasses;

  const textInput = document.createElement('input');
  textInput.type = 'text';
  textInput.id = `${originalId}-input`;
  textInput.autocomplete = 'off';
  textInput.spellcheck = false;
  textInput.setAttribute('role', 'combobox');
  textInput.setAttribute('aria-autocomplete', 'list');
  textInput.setAttribute('aria-expanded', 'false');
  textInput.setAttribute('aria-controls', listboxId);
  textInput.setAttribute('aria-haspopup', 'listbox');
  if (originalAriaLabel) {
    textInput.setAttribute('aria-label', originalAriaLabel);
  }
  if (originalRequired) {
    textInput.required = true;
  }
  textInput.className = isCompact
    ? 'flex-1 min-w-0 bg-transparent border-0 p-0 text-base md:text-sm font-medium text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none focus:ring-0'
    : 'flex-1 min-w-0 bg-transparent border-0 p-0 text-base md:text-sm font-medium text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none focus:ring-0';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.tabIndex = -1;
  clearBtn.className = 'hidden shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors focus:outline-none focus:ring-2 focus:ring-primary';
  clearBtn.innerHTML = '<span class="material-symbols-outlined text-[18px] leading-none" aria-hidden="true">close</span>';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.tabIndex = -1;
  toggleBtn.className = 'shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-md text-on-surface-variant hover:text-on-surface transition-colors focus:outline-none';
  toggleBtn.innerHTML = '<span class="material-symbols-outlined text-[20px] leading-none transition-transform duration-150" aria-hidden="true">expand_more</span>';

  controlBox.appendChild(textInput);
  controlBox.appendChild(clearBtn);
  controlBox.appendChild(toggleBtn);
  root.appendChild(hiddenInput);
  root.appendChild(controlBox);

  // Replace target <select>/<input> or append into container
  if (isSelectOrInput && targetEl.parentNode) {
    targetEl.parentNode.replaceChild(root, targetEl);
    // Point any associated <label for="originalId"> to the visible input for native click-to-focus
    const assocLabel = document.querySelector(`label[for="${CSS.escape(originalId)}"]`);
    if (assocLabel) {
      assocLabel.setAttribute('for', textInput.id);
    }
  } else {
    targetEl.innerHTML = '';
    targetEl.appendChild(root);
  }

  // Create floating portal listbox (appended to nearest <dialog> or document.body to guarantee zero clipping)
  const portal = document.createElement('div');
  portal.id = listboxId;
  portal.setAttribute('role', 'listbox');
  portal.setAttribute('data-preserve-language', '');
  portal.setAttribute('data-vehicle-combobox-portal', uid);
  portal.className = 'hidden fixed z-[95] bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl overflow-y-auto overscroll-contain py-1.5';
  portal.style.boxShadow = '0 16px 40px -10px rgba(0, 0, 0, 0.22)';

  const getPortalHost = () => root.closest('dialog') || document.body;

  // Component state
  let currentValue = '';
  let currentMakeSlug = resolveCanonicalMake(initialMakeSlug)?.slug || String(initialMakeSlug || '').trim();
  let isOpen = false;
  let isTyping = false;
  let queryText = '';
  let activeIndex = -1;
  let renderedOptions = []; // [{ id, value, makeSlug, label, kind }]

  const getLang = () => getActiveLanguage();

  const getDisplayLabelForValue = (val) => {
    const clean = String(val ?? '').trim();
    if (!clean || clean.toLowerCase() === 'all') return '';
    const lang = getLang();
    if (type === 'make') {
      return getMakeLabel(clean, lang);
    }
    return getModelLabel(currentMakeSlug, clean, lang);
  };

  const syncClearVisibility = () => {
    const hasContent = Boolean(currentValue) || Boolean(textInput.value.trim());
    clearBtn.classList.toggle('hidden', !hasContent);
  };

  const syncStaticLabels = () => {
    const lang = getLang();
    const copy = getCopy(lang);
    const defaultPh = type === 'make'
      ? (allowAll ? copy.makeFilterPlaceholder : copy.makePlaceholder)
      : (allowAll ? copy.modelFilterPlaceholder : copy.modelPlaceholder);
    textInput.placeholder = placeholder || defaultPh;
    clearBtn.setAttribute('aria-label', copy.clearSelection);
    toggleBtn.setAttribute('aria-label', copy.toggleMenu);
    if (!isTyping) {
      textInput.value = getDisplayLabelForValue(currentValue);
    }
    syncClearVisibility();
  };

  const isTouchDevice = () => (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(pointer: coarse)')?.matches || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && window.innerWidth < 1024))
  );

  const positionPortal = () => {
    if (!isOpen) return;
    const rect = controlBox.getBoundingClientRect();
    const vv = window.visualViewport;
    const viewportHeight = vv ? vv.height : window.innerHeight;
    const viewportWidth = vv ? vv.width : window.innerWidth;
    const offsetTop = vv ? vv.offsetTop : 0;
    const offsetLeft = vv ? vv.offsetLeft : 0;
    const bottomNavEl = document.querySelector('nav.mobile-bottom-nav');
    const bottomNavHeight = bottomNavEl && getComputedStyle(bottomNavEl).display !== 'none'
      ? bottomNavEl.getBoundingClientRect().height
      : 0;
    const keyboardOpen = vv ? (window.innerHeight - vv.height > 120) : false;
    const bottomInset = keyboardOpen ? 8 : Math.max(8, bottomNavHeight + 8);
    const margin = 8;

    const visibleTop = offsetTop + margin;
    const visibleBottom = offsetTop + viewportHeight - bottomInset;
    const rectTopInVp = rect.top + offsetTop;
    const rectBottomInVp = rect.bottom + offsetTop;
    const spaceBelow = Math.max(0, visibleBottom - rectBottomInVp);
    const spaceAbove = Math.max(0, rectTopInVp - visibleTop);
    const openUpward = spaceBelow < 200 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(140, Math.min(340, (openUpward ? spaceAbove : spaceBelow) - 8));

    const minWidth = Math.max(rect.width, Math.min(260, viewportWidth - margin * 2));
    const clampedWidth = Math.min(Math.max(rect.width, minWidth), viewportWidth - margin * 2);
    let left = rect.left + offsetLeft;
    if (left + clampedWidth > offsetLeft + viewportWidth - margin) {
      left = Math.max(offsetLeft + margin, offsetLeft + viewportWidth - margin - clampedWidth);
    }
    if (left < offsetLeft + margin) left = offsetLeft + margin;

    portal.dir = document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl';
    portal.style.left = `${Math.round(left)}px`;
    portal.style.width = `${Math.round(clampedWidth)}px`;
    portal.style.maxHeight = `${Math.round(maxHeight)}px`;

    if (openUpward) {
      portal.style.top = 'auto';
      portal.style.bottom = `${Math.round(Math.max(margin, window.innerHeight - rect.top + 6))}px`;
    } else {
      portal.style.bottom = 'auto';
      portal.style.top = `${Math.round(Math.max(margin, rect.bottom + 6))}px`;
    }
  };

  const updateActiveDescendant = () => {
    const optionEls = portal.querySelectorAll('[role="option"]');
    optionEls.forEach((el, idx) => {
      const active = idx === activeIndex;
      el.classList.toggle('bg-surface-container-high', active);
      el.setAttribute('data-active', active ? 'true' : 'false');
      if (active) {
        textInput.setAttribute('aria-activedescendant', el.id);
        el.scrollIntoView({ block: 'nearest' });
      }
    });
    if (activeIndex < 0 || activeIndex >= optionEls.length) {
      textInput.removeAttribute('aria-activedescendant');
    }
  };

  const renderSectionHeader = (title) => `
    <div class="px-3.5 pt-2 pb-1 text-[11px] font-bold tracking-wide text-on-surface-variant bg-surface-container-low/70 border-y border-outline-variant/40 first:border-t-0 select-none" role="presentation">
      ${escapeHtml(title)}
    </div>
  `;

  const renderOptionRow = (opt, index, { isSelected, primaryHtml, secondaryHtml = '', badgeText = '' }) => {
    const optId = `${uid}-opt-${index}`;
    opt.id = optId;
    return `
      <div
        id="${optId}"
        role="option"
        aria-selected="${isSelected ? 'true' : 'false'}"
        data-opt-index="${index}"
        class="flex items-center justify-between gap-2 min-h-[44px] px-3.5 py-2 cursor-pointer text-sm transition-colors hover:bg-surface-container-low ${isSelected ? 'bg-surface-container-low/90 font-bold text-on-surface' : 'text-on-surface'}"
      >
        <div class="min-w-0 flex-1 flex flex-col">
          <span class="whitespace-normal break-words leading-snug">${primaryHtml}</span>
          ${secondaryHtml ? `<span class="text-[11px] text-on-surface-variant whitespace-normal break-words leading-tight mt-0.5">${secondaryHtml}</span>` : ''}
        </div>
        <div class="shrink-0 flex items-center gap-1.5">
          ${badgeText ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-surface-container-high text-on-surface-variant border border-outline-variant/60 whitespace-nowrap">${escapeHtml(badgeText)}</span>` : ''}
          ${isSelected ? '<span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">check</span>' : ''}
        </div>
      </div>
    `;
  };

  const buildSecondaryHint = (entry, rawQuery, lang) => {
    const primary = lang === 'en' ? entry.en : entry.ar;
    const alternate = lang === 'en' ? entry.ar : entry.en;
    if (!alternate || alternate === primary) return '';
    if (rawQuery) {
      const primaryHit = findNormalizedMatchRange(primary, rawQuery);
      const altHit = findNormalizedMatchRange(alternate, rawQuery);
      if (!primaryHit && altHit) {
        return highlightVehicleMatchHtml(alternate, rawQuery);
      }
      if (!primaryHit && !altHit) {
        return escapeHtml(alternate);
      }
    }
    return escapeHtml(alternate);
  };

  const renderOptions = () => {
    const lang = getLang();
    const copy = getCopy(lang);
    const q = isTyping ? queryText : '';
    renderedOptions = [];
    const chunks = [];

    // Optional "All Makes" / "All Models" top option for filter mode
    if (allowAll && !q.trim()) {
      const allLabel = type === 'make' ? copy.allMakes : copy.allModels;
      const opt = { value: '', makeSlug: currentMakeSlug, label: '', kind: 'all' };
      const idx = renderedOptions.push(opt) - 1;
      chunks.push(renderOptionRow(opt, idx, {
        isSelected: !currentValue,
        primaryHtml: `<span class="inline-flex items-center gap-1.5 font-bold text-primary"><span class="material-symbols-outlined text-[16px]" aria-hidden="true">apps</span><span>${escapeHtml(allLabel)}</span></span>`
      }));
    }

    if (type === 'make') {
      const searchRes = searchMakes(q, lang);
      if (!searchRes.isFiltered) {
        if (searchRes.popular.length > 0) {
          chunks.push(renderSectionHeader(copy.popularHeader));
          for (const make of searchRes.popular) {
            const primary = lang === 'en' ? make.en : make.ar;
            const opt = { value: make.slug, makeSlug: make.slug, label: primary, kind: 'make' };
            const idx = renderedOptions.push(opt) - 1;
            chunks.push(renderOptionRow(opt, idx, {
              isSelected: currentValue === make.slug,
              primaryHtml: escapeHtml(primary),
              secondaryHtml: buildSecondaryHint(make, '', lang)
            }));
          }
        }
        if (searchRes.others.length > 0) {
          chunks.push(renderSectionHeader(copy.allBrandsHeader));
          for (const make of searchRes.others) {
            const primary = lang === 'en' ? make.en : make.ar;
            const opt = { value: make.slug, makeSlug: make.slug, label: primary, kind: 'make' };
            const idx = renderedOptions.push(opt) - 1;
            chunks.push(renderOptionRow(opt, idx, {
              isSelected: currentValue === make.slug,
              primaryHtml: escapeHtml(primary),
              secondaryHtml: buildSecondaryHint(make, '', lang)
            }));
          }
        }
      } else if (searchRes.results.length > 0) {
        for (const make of searchRes.results) {
          const primary = lang === 'en' ? make.en : make.ar;
          const opt = { value: make.slug, makeSlug: make.slug, label: primary, kind: 'make' };
          const idx = renderedOptions.push(opt) - 1;
          chunks.push(renderOptionRow(opt, idx, {
            isSelected: currentValue === make.slug,
            primaryHtml: highlightVehicleMatchHtml(primary, q),
            secondaryHtml: buildSecondaryHint(make, q, lang)
          }));
        }
      } else {
        chunks.push(`<div class="px-4 py-6 text-center text-sm text-on-surface-variant" role="presentation">${escapeHtml(copy.noResults)}</div>`);
      }
    } else {
      const searchRes = searchModels(q, currentMakeSlug, lang, { limit: 60 });
      if (searchRes.isCrossBrand) {
        chunks.push(renderSectionHeader(copy.modelFirstHeader));
      } else if (searchRes.make && !q.trim()) {
        const makeTitle = lang === 'en' ? searchRes.make.en : searchRes.make.ar;
        chunks.push(renderSectionHeader(`${copy.modelsOfPrefix} ${makeTitle}`));
      }

      if (searchRes.results.length > 0) {
        for (const { make, model } of searchRes.results) {
          const primary = lang === 'en' ? model.en : model.ar;
          const badge = searchRes.isCrossBrand ? (lang === 'en' ? make.en : make.ar) : '';
          const opt = { value: model.slug, makeSlug: make.slug, label: primary, kind: 'model' };
          const idx = renderedOptions.push(opt) - 1;
          chunks.push(renderOptionRow(opt, idx, {
            isSelected: currentValue === model.slug && (!currentMakeSlug || currentMakeSlug === make.slug),
            primaryHtml: q ? highlightVehicleMatchHtml(primary, q) : escapeHtml(primary),
            secondaryHtml: buildSecondaryHint(model, q, lang),
            badgeText: badge
          }));
        }
      } else {
        chunks.push(`<div class="px-4 py-6 text-center text-sm text-on-surface-variant" role="presentation">${escapeHtml(copy.noResults)}</div>`);
      }
    }

    portal.innerHTML = chunks.join('');
    if (activeIndex >= renderedOptions.length) {
      activeIndex = renderedOptions.length > 0 ? 0 : -1;
    }
    updateActiveDescendant();
  };

  const open = ({ resetTyping = false } = {}) => {
    if (resetTyping) {
      isTyping = false;
      queryText = '';
    }
    if (!portal.isConnected) {
      getPortalHost().appendChild(portal);
    }
    isOpen = true;
    portal.classList.remove('hidden');
    textInput.setAttribute('aria-expanded', 'true');
    const chevron = toggleBtn.querySelector('.material-symbols-outlined');
    if (chevron) chevron.style.transform = 'rotate(180deg)';
    renderOptions();
    positionPortal();
  };

  const close = ({ restoreText = true } = {}) => {
    if (!isOpen) return;
    isOpen = false;
    isTyping = false;
    queryText = '';
    activeIndex = -1;
    portal.classList.add('hidden');
    textInput.setAttribute('aria-expanded', 'false');
    textInput.removeAttribute('aria-activedescendant');
    const chevron = toggleBtn.querySelector('.material-symbols-outlined');
    if (chevron) chevron.style.transform = '';
    if (restoreText) {
      textInput.value = getDisplayLabelForValue(currentValue);
      syncClearVisibility();
    }
  };

  const commitValue = (newVal, { silent = false, autoMakeSlug = '' } = {}) => {
    const cleanVal = String(newVal ?? '').trim();
    const canonicalVal = cleanVal.toLowerCase() === 'all' ? '' : cleanVal;

    // Normalize make or model slug when possible while keeping unknown custom values safe
    let resolvedSlug = canonicalVal;
    let resolvedAutoMake = autoMakeSlug;

    if (canonicalVal) {
      if (type === 'make') {
        const makeEntry = resolveCanonicalMake(canonicalVal);
        if (makeEntry) resolvedSlug = makeEntry.slug;
      } else {
        const modelRes = resolveCanonicalModel(autoMakeSlug || currentMakeSlug, canonicalVal);
        if (modelRes) {
          if (!modelRes.isLegacyFamily && modelRes.model) {
            resolvedSlug = modelRes.model.slug;
          } else if (modelRes.isLegacyFamily && modelRes.family) {
            resolvedSlug = modelRes.family.legacySlugs[0];
          }
          if (!resolvedAutoMake && modelRes.make) {
            resolvedAutoMake = modelRes.make.slug;
          }
        }
      }
    }

    const prevValue = currentValue;
    currentValue = resolvedSlug;
    hiddenInput.value = currentValue;
    isTyping = false;
    queryText = '';

    if (type === 'model' && resolvedAutoMake && !currentMakeSlug) {
      currentMakeSlug = resolvedAutoMake;
      if (typeof onAutoSelectMake === 'function') {
        onAutoSelectMake(resolvedAutoMake, { silent });
      }
    }

    textInput.value = getDisplayLabelForValue(currentValue);
    syncClearVisibility();

    if (!silent && prevValue !== currentValue) {
      hiddenInput.dispatchEvent(new Event('change', { bubbles: true }));
      if (typeof onSelect === 'function') {
        onSelect(currentValue, { makeSlug: type === 'make' ? currentValue : currentMakeSlug });
      }
    }
  };

  const selectOptionAtIndex = (index) => {
    const opt = renderedOptions[index];
    if (!opt) return;
    close({ restoreText: false });
    const prevValue = currentValue;
    commitValue(opt.value, {
      silent: false,
      autoMakeSlug: type === 'model' && opt.kind === 'model' ? opt.makeSlug : ''
    });
    // Even if selecting the same value again in an auto-advance flow, notify listener if requested
    if (prevValue === currentValue && opt.value && typeof onSelect === 'function') {
      onSelect(currentValue, { makeSlug: type === 'make' ? currentValue : currentMakeSlug, unchanged: true });
    }
  };

  // Event handlers
  const handleInput = () => {
    isTyping = true;
    queryText = textInput.value;
    activeIndex = 0;
    syncClearVisibility();
    if (!isOpen) {
      open();
    } else {
      renderOptions();
      positionPortal();
    }
  };

  const handleFocus = () => {
    // Select existing text on desktop only; on mobile touch devices textInput.select()
    // triggers the OS Copy/Paste toolbar right over the dropdown and keyboard.
    if (textInput.value && !isTyping && !isTouchDevice()) {
      try {
        textInput.select();
      } catch {}
    }
    open({ resetTyping: true });
  };

  const handleKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen) {
        open();
        activeIndex = renderedOptions.length > 0 ? 0 : -1;
      } else if (renderedOptions.length > 0) {
        activeIndex = (activeIndex + 1) % renderedOptions.length;
      }
      updateActiveDescendant();
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        open();
        activeIndex = renderedOptions.length > 0 ? renderedOptions.length - 1 : -1;
      } else if (renderedOptions.length > 0) {
        activeIndex = activeIndex <= 0 ? renderedOptions.length - 1 : activeIndex - 1;
      }
      updateActiveDescendant();
      return;
    }

    if (event.key === 'Enter') {
      if (isOpen) {
        event.preventDefault();
        if (activeIndex >= 0 && renderedOptions[activeIndex]) {
          selectOptionAtIndex(activeIndex);
        } else if (renderedOptions.length > 0) {
          // If typing, pick first real result (skip "All" if typing)
          selectOptionAtIndex(0);
        } else {
          close({ restoreText: true });
        }
      }
      return;
    }

    if (event.key === 'Escape') {
      if (isOpen) {
        event.preventDefault();
        event.stopPropagation();
        close({ restoreText: true });
      }
      return;
    }

    if (event.key === 'Tab') {
      close({ restoreText: true });
    }
  };

  const handleClearClick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    commitValue('', { silent: false });
    textInput.focus();
    open({ resetTyping: true });
  };

  const handleToggleClick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (isOpen) {
      close({ restoreText: true });
    } else {
      textInput.focus();
      open({ resetTyping: true });
    }
  };

  let pointerStartX = 0;
  let pointerStartY = 0;
  let pointerDragged = false;

  const handlePortalPointerDown = (event) => {
    pointerStartX = event.clientX || 0;
    pointerStartY = event.clientY || 0;
    pointerDragged = false;
    // Prevent blur flicker on desktop mouse clicks without blocking native touch scrolling
    if (event.pointerType === 'mouse') {
      const optEl = event.target.closest('[role="option"]');
      if (optEl) event.preventDefault();
    }
  };

  const handlePortalPointerMove = (event) => {
    if (pointerDragged) return;
    const dx = Math.abs((event.clientX || 0) - pointerStartX);
    const dy = Math.abs((event.clientY || 0) - pointerStartY);
    if (dx > 8 || dy > 8) {
      pointerDragged = true;
    }
  };

  const handlePortalClick = (event) => {
    if (pointerDragged) {
      pointerDragged = false;
      return;
    }
    const optEl = event.target.closest('[role="option"]');
    if (!optEl) return;
    event.preventDefault();
    const idx = Number(optEl.getAttribute('data-opt-index'));
    if (Number.isInteger(idx)) {
      selectOptionAtIndex(idx);
    }
  };

  const handleDocumentPointerDown = (event) => {
    if (!isOpen) return;
    if (root.contains(event.target) || portal.contains(event.target)) return;
    close({ restoreText: true });
  };

  const handleReposition = (event) => {
    if (!isOpen) return;
    // Never recalculate portal geometry while scrolling inside the dropdown list itself
    if (event && event.type === 'scroll' && (event.target === portal || portal.contains(event.target))) {
      return;
    }
    positionPortal();
  };

  const handleLanguageChanged = () => {
    syncStaticLabels();
    if (isOpen) {
      renderOptions();
      positionPortal();
    }
  };

  textInput.addEventListener('input', handleInput);
  textInput.addEventListener('focus', handleFocus);
  textInput.addEventListener('click', () => {
    if (!isOpen) open({ resetTyping: true });
  });
  textInput.addEventListener('keydown', handleKeyDown);
  clearBtn.addEventListener('click', handleClearClick);
  toggleBtn.addEventListener('click', handleToggleClick);
  portal.addEventListener('pointerdown', handlePortalPointerDown);
  portal.addEventListener('pointermove', handlePortalPointerMove, { passive: true });
  portal.addEventListener('click', handlePortalClick);
  document.addEventListener('pointerdown', handleDocumentPointerDown, true);
  window.addEventListener('scroll', handleReposition, true);
  window.addEventListener('resize', handleReposition);
  window.visualViewport?.addEventListener('resize', handleReposition);
  window.visualViewport?.addEventListener('scroll', handleReposition);
  window.addEventListener('seller-language-changed', handleLanguageChanged);

  // Initialize starting value silently
  if (startingValue) {
    commitValue(startingValue, { silent: true });
  } else {
    syncStaticLabels();
  }

  const api = {
    root,
    hiddenInput,
    textInput,
    portal,
    getValue: () => currentValue,
    setValue: (val, opts = {}) => commitValue(val, opts),
    getMakeSlug: () => currentMakeSlug,
    setMakeSlug: (makeSlug, { clearIncompatible = true, silent = true } = {}) => {
      const canonical = resolveCanonicalMake(makeSlug)?.slug || '';
      currentMakeSlug = canonical;
      if (type === 'model' && clearIncompatible && currentValue) {
        if (!canonical) {
          // Keep current model only if valid; when make is cleared, clear model so filter stays consistent
          commitValue('', { silent });
        } else {
          const validModels = getModelsForMake(canonical);
          const stillValid = validModels.some(m => m.slug === currentValue);
          if (!stillValid) {
            const legacyCheck = resolveCanonicalModel(canonical, currentValue);
            if (!legacyCheck) {
              commitValue('', { silent });
            }
          }
        }
      }
      if (!isTyping) {
        textInput.value = getDisplayLabelForValue(currentValue);
        syncClearVisibility();
      }
      if (isOpen) {
        renderOptions();
      }
    },
    setRequired: (isReq) => {
      textInput.required = Boolean(isReq);
    },
    open: () => {
      textInput.focus();
      open({ resetTyping: true });
    },
    close: () => close({ restoreText: true }),
    focus: () => textInput.focus(),
    refreshLanguage: () => handleLanguageChanged(),
    destroy: () => {
      close({ restoreText: false });
      portal.remove();
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
      window.visualViewport?.removeEventListener('resize', handleReposition);
      window.visualViewport?.removeEventListener('scroll', handleReposition);
      window.removeEventListener('seller-language-changed', handleLanguageChanged);
    }
  };

  // Attach compatibility hooks on hiddenInput so `openSelectDropdown(el)` opens the combobox!
  hiddenInput.__vehicleCombobox = api;
  hiddenInput.focus = () => api.focus();
  hiddenInput.showPicker = () => api.open();

  return api;
}

/**
 * Convenience helper to wire a paired Make + Model searchable combobox (+ optional dynamic Year 2027..1980 select).
 */
export function createVehicleComboboxPair({
  makeEl,
  modelEl,
  yearEl = null,
  allowAll = true,
  required = false,
  variant = 'default',
  initialMake = '',
  initialModel = '',
  initialYear = '',
  autoAdvance = true,
  onChange = null
} = {}) {
  const canonicalInitialMake = resolveCanonicalMake(initialMake)?.slug || String(initialMake || '').trim();

  let makeCombo = null;
  let modelCombo = null;
  let syncing = false;

  const notifyChange = (changedField) => {
    if (typeof onChange === 'function') {
      onChange({
        changedField,
        make: makeCombo ? makeCombo.getValue() : '',
        model: modelCombo ? modelCombo.getValue() : '',
        year: yearEl ? String(yearEl.value || '').trim() : ''
      });
    }
  };

  makeCombo = mountVehicleCombobox(makeEl, {
    type: 'make',
    allowAll,
    required,
    variant,
    initialValue: canonicalInitialMake,
    onSelect: (newMakeSlug) => {
      if (syncing) return;
      syncing = true;
      if (modelCombo) {
        modelCombo.setMakeSlug(newMakeSlug, { clearIncompatible: true, silent: true });
      }
      syncing = false;
      notifyChange('make');
      const coarseTouch = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)')?.matches || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && window.innerWidth < 1024));
      if (autoAdvance && !coarseTouch && newMakeSlug && modelCombo) {
        window.setTimeout(() => modelCombo.open(), 20);
      }
    }
  });

  modelCombo = mountVehicleCombobox(modelEl, {
    type: 'model',
    allowAll,
    required,
    variant,
    initialValue: initialModel,
    initialMakeSlug: makeCombo ? makeCombo.getValue() : canonicalInitialMake,
    onAutoSelectMake: (parentMakeSlug, { silent } = {}) => {
      if (!makeCombo || !parentMakeSlug) return;
      syncing = true;
      makeCombo.setValue(parentMakeSlug, { silent: Boolean(silent) });
      syncing = false;
    },
    onSelect: () => {
      if (syncing) return;
      notifyChange('model');
    }
  });

  if (yearEl) {
    populateVehicleYearSelect(yearEl, { allowAll, selectedValue: initialYear });
    yearEl.addEventListener('change', () => notifyChange('year'));
    window.addEventListener('seller-language-changed', () => {
      populateVehicleYearSelect(yearEl, { allowAll, selectedValue: yearEl.value });
    });
  }

  return {
    make: makeCombo,
    model: modelCombo,
    year: yearEl,
    getValues: () => ({
      make: makeCombo ? makeCombo.getValue() : '',
      model: modelCombo ? modelCombo.getValue() : '',
      year: yearEl ? String(yearEl.value || '').trim() : ''
    }),
    setValues: ({ make = '', model = '', year } = {}, { silent = true } = {}) => {
      syncing = true;
      const canonMake = resolveCanonicalMake(make)?.slug || String(make || '').trim();
      if (makeCombo) {
        makeCombo.setValue(canonMake, { silent });
      }
      if (modelCombo) {
        modelCombo.setMakeSlug(canonMake, { clearIncompatible: false, silent: true });
        modelCombo.setValue(model || '', { silent });
      }
      if (yearEl && year !== undefined) {
        populateVehicleYearSelect(yearEl, { allowAll, selectedValue: year });
      }
      syncing = false;
    },
    refreshLanguage: () => {
      makeCombo?.refreshLanguage();
      modelCombo?.refreshLanguage();
      if (yearEl) populateVehicleYearSelect(yearEl, { allowAll, selectedValue: yearEl.value });
    },
    destroy: () => {
      makeCombo?.destroy();
      modelCombo?.destroy();
    }
  };
}
