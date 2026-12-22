  import { createListing, uploadListingPhoto } from "/src/features/listings/listings-api.js";
  import { ensureSellerAuth, auth, onAuthStateChanged, getAccessToken } from "/src/features/auth/auth-api.js";
  import { getSellerProfile, fetchSellerWarrantySettings } from "/src/features/seller/seller-api.js";
  import { apiUrl } from "/src/shared/lib/api-client.js";
  import { photoAnalysisPayload, planPhotoPrefill } from "/src/features/seller/photo-prefill.js";
  import { guardSellerPage } from "/seller-auth-guard.js";
  import {
    OTHER_CATEGORY_NAME,
    OTHER_PART_NAME,
    POSITION_TYPES,
    PRODUCT_CATEGORIES,
    formatPartWithPosition,
    getCategories,
    getCategoryRecord,
    getPartIncludedComponents,
    getPartPositionOptions,
    getPartPositionType,
    getPartRecord,
    getPositionOptions,
    getSubcategories,
    isOtherTaxonomyValue,
    isPartEngineCCSensitive,
    resolveLegacyCategoryAndPart
  } from "/src/shared/lib/product-categories.js";
  import { parseYearField, formatCompactYearField } from "/src/features/seller/csv-import.js";
  import { listingYearError } from "/src/lib/year-guard.js";
  import { openSelectDropdown, escapeHtml, sanitizeImageUrl } from "/src/shared/lib/html-utils.js";
  import { MAX_PHOTOS_PER_LISTING, validateImageFile, validateListingPhotos } from "/src/shared/lib/limits-and-guards.js";
  import { supportsLiveCamera, openCameraCaptureModal } from "/src/shared/ui/camera-capture.js";
  import { buildDefaultPartName, formatVehicleDisplay, resolvePartName, VEHICLE_YEAR_MAX, VEHICLE_YEAR_MIN } from "/src/features/listings/vehicle-catalog.js";
  import { createVehicleComboboxPair } from "/src/features/listings/vehicle-combobox.js";
  import { clampStep, canJumpToStep, validateWizardStep, serializeDraft, parseDraft, parseLastCar, serializeLastCar, WIZARD_DRAFT_KEY, WIZARD_LAST_CAR_KEY, WIZARD_CLONE_KEY } from "/src/features/seller/creation-wizard.js";
  import { parseOptionalPrice, confirmMissingPrice } from "/src/features/listings/optional-price.js";
  import {
    DEFAULT_INSURED_DELIVERY_TERMS,
    formatWarrantyLabel,
    normalizeSellerWarrantyPolicy,
    resolveSellerWarrantyDaysForCategory,
    validateWarrantyDays
  } from "/src/features/listings/warranty-policy.js";
  import {
    MANUFACTURER_COUNTRIES,
    PART_TYPES,
    formatPartConditionForStorage,
    validatePartCondition
  } from "/src/features/listings/part-condition.js";
  import {
    ENGINE_CC_SHOW_ALL_SENTINEL,
    formatEngineCCLabel,
    isEngineCCDefaultAllCategory,
    isEngineCCRecommendedCategory,
    normalizeEngineCC,
    populateEngineCCSelect
  } from "/src/data/engineDisplacements.js";

  const vehiclePair = createVehicleComboboxPair({
    makeEl: document.getElementById('create-make'),
    modelEl: document.getElementById('create-model'),
    allowAll: false,
    required: true,
    variant: 'light',
    autoAdvance: false
  });
  const makeSelect = vehiclePair.make.hiddenInput;
  const modelSelect = vehiclePair.model.hiddenInput;
  const engineCCSelect = document.getElementById('create-engine-cc');
  const engineCCHintEl = document.getElementById('create-engine-cc-hint');
  const engineCCHintTextEl = document.getElementById('create-engine-cc-hint-text');
  let engineCCManuallySelected = false;
  let engineCCForceShowAll = false;
  const yearSelect = document.getElementById('create-year');
  const createYearContainer = document.getElementById('create-year-container');
  const createYearMenu = document.getElementById('create-year-menu');
  const createYearOptions = document.getElementById('create-year-options');
  const createYearPlaceholder = document.getElementById('create-year-placeholder');
  const createYearValueEl = document.getElementById('create-year-value');
  const createYearClearBtn = document.getElementById('create-year-clear');
  const createYearDoneBtn = document.getElementById('create-year-done');
  const categorySelect = document.getElementById('create-category');
  const subcategorySelect = document.getElementById('create-subcategory');
  const customPartWrap = document.getElementById('create-custom-part-wrap');
  const customPartNameInput = document.getElementById('create-custom-part-name');
  const positionWrap = document.getElementById('create-position-wrap');
  const positionPillsEl = document.getElementById('create-position-pills');
  const positionErrorEl = document.getElementById('create-position-error');
  const halfCutComponentsWrap = document.getElementById('create-halfcut-components-wrap');
  const halfCutComponentsListEl = document.getElementById('create-halfcut-components-list');
  const partNameInput = document.getElementById('create-part-name');
  const partNamePreview = document.getElementById('create-part-name-preview');

  let activePositionType = POSITION_TYPES.NONE;
  let selectedPosition = '';
  let activeHalfCutKey = '';
  let selectedHalfCutComponents = [];
  let partNameManuallyEdited = false;

  function isOtherPartSelected() {
    return isOtherTaxonomyValue(categorySelect?.value) || isOtherTaxonomyValue(subcategorySelect?.value);
  }

  function syncCustomPartNameUI() {
    const isOther = isOtherPartSelected();
    if (customPartWrap) customPartWrap.classList.toggle('hidden', !isOther);
    if (customPartNameInput) {
      customPartNameInput.required = isOther;
    }
  }

  function computeCleanDefaultTitle() {
    if (isOtherPartSelected()) {
      return String(customPartNameInput?.value || '').trim();
    }
    const sub = String(subcategorySelect?.value || '').trim();
    if (!sub) return '';
    if (selectedHalfCutComponents.length > 0) {
      return `${sub} (${selectedHalfCutComponents.join('، ')})`;
    }
    if (activePositionType !== POSITION_TYPES.NONE && selectedPosition) {
      return formatPartWithPosition(sub, selectedPosition, 'ar');
    }
    return sub;
  }

  function syncHalfCutComponentsUI({ resetSelection = false } = {}) {
    const cat = String(categorySelect?.value || '').trim();
    const sub = String(subcategorySelect?.value || '').trim();
    const components = sub ? getPartIncludedComponents(sub, cat) : [];
    const partKey = `${cat}::${sub}`;

    if (components.length === 0) {
      activeHalfCutKey = '';
      selectedHalfCutComponents = [];
      if (halfCutComponentsWrap) halfCutComponentsWrap.classList.add('hidden');
      if (halfCutComponentsListEl) halfCutComponentsListEl.innerHTML = '';
      return;
    }

    if (resetSelection || activeHalfCutKey !== partKey) {
      activeHalfCutKey = partKey;
      selectedHalfCutComponents = [...components];
    } else {
      selectedHalfCutComponents = selectedHalfCutComponents.filter((item) => components.includes(item));
    }

    if (halfCutComponentsWrap) halfCutComponentsWrap.classList.remove('hidden');
    if (halfCutComponentsListEl) {
      halfCutComponentsListEl.innerHTML = components.map((comp) => {
        const checked = selectedHalfCutComponents.includes(comp);
        return `<label data-preserve-language class="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer select-none ${
          checked
            ? 'bg-primary text-white border-primary shadow-sm'
            : 'bg-surface-container-lowest text-on-surface border-outline-variant hover:border-secondary hover:bg-surface-container'
        }">
          <input type="checkbox" data-halfcut-component="${escapeHtml(comp)}" ${checked ? 'checked' : ''} class="h-3.5 w-3.5 rounded border-outline-variant text-primary focus:ring-0">
          <span>${escapeHtml(comp)}</span>
        </label>`;
      }).join('');
    }
  }

  halfCutComponentsListEl?.addEventListener('change', (e) => {
    const input = e.target.closest('input[data-halfcut-component]');
    if (!input) return;
    const cat = String(categorySelect?.value || '').trim();
    const sub = String(subcategorySelect?.value || '').trim();
    const allComponents = sub ? getPartIncludedComponents(sub, cat) : [];
    const checkedValues = new Set(
      Array.from(halfCutComponentsListEl.querySelectorAll('input[data-halfcut-component]:checked'))
        .map((el) => el.getAttribute('data-halfcut-component') || '')
    );
    selectedHalfCutComponents = allComponents.filter((comp) => checkedValues.has(comp));
    syncHalfCutComponentsUI({ resetSelection: false });
    updatePartNamePreview({ autoPopulate: true });
  });

  function syncPositionSelectorUI() {
    const cat = String(categorySelect?.value || '').trim();
    const sub = String(subcategorySelect?.value || '').trim();
    activePositionType = sub ? getPartPositionType(sub, cat) : POSITION_TYPES.NONE;
    syncHalfCutComponentsUI({ resetSelection: false });

    if (activePositionType === POSITION_TYPES.NONE) {
      selectedPosition = '';
      if (positionWrap) positionWrap.classList.add('hidden');
      if (positionPillsEl) positionPillsEl.innerHTML = '';
      if (positionErrorEl) positionErrorEl.classList.add('hidden');
      return;
    }

    const options = getPartPositionOptions(sub, cat);
    if (!options.some(opt => opt.id === selectedPosition)) {
      selectedPosition = '';
    }
    if (positionWrap) positionWrap.classList.remove('hidden');
    if (positionErrorEl) positionErrorEl.classList.add('hidden');

    if (positionPillsEl) {
      const isEn = String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en');
      positionPillsEl.innerHTML = options.map(opt => {
        const isActive = selectedPosition === opt.id;
        return `<button
          type="button"
          role="radio"
          aria-checked="${isActive ? 'true' : 'false'}"
          data-position-option="${escapeHtml(opt.id)}"
          data-preserve-language
          class="min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
            isActive
              ? 'bg-primary text-white border-primary shadow-sm'
              : 'bg-surface-container-lowest text-on-surface border-outline-variant hover:border-secondary hover:bg-surface-container'
          }"
        >${escapeHtml(isEn ? opt.en : opt.ar)}</button>`;
      }).join('');
    }
  }

  positionPillsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-position-option]');
    if (!btn) return;
    selectedPosition = btn.getAttribute('data-position-option') || '';
    if (positionErrorEl) positionErrorEl.classList.add('hidden');
    syncPositionSelectorUI();
    updatePartNamePreview({ autoPopulate: true });
  });

  function updatePartNamePreview({ autoPopulate = false } = {}) {
    if (!partNameInput || !partNamePreview) return;
    const cleanDefaultTitle = computeCleanDefaultTitle();
    const fullAutoName = buildDefaultPartName({
      subcategory: subcategorySelect?.value || '',
      category: categorySelect?.value || '',
      position: activePositionType !== POSITION_TYPES.NONE ? selectedPosition : '',
      make: makeSelect?.value || '',
      model: modelSelect?.value || '',
      year: yearSelect?.value || '',
      lang: 'ar'
    });

    if (autoPopulate && !partNameManuallyEdited) {
      partNameInput.value = fullAutoName || cleanDefaultTitle;
    }

    const defaultPlaceholder = window.sellerTranslate?.('يتم توليده تلقائياً من اسم القطعة والجهة (يمكنك تعديله)')
      || 'يتم توليده تلقائياً من اسم القطعة والجهة (يمكنك تعديله)';
    partNameInput.placeholder = cleanDefaultTitle || fullAutoName || defaultPlaceholder;

    const currentValue = partNameInput.value.trim();
    if (currentValue && partNameManuallyEdited) {
      partNamePreview.className = 'mt-1.5 text-xs text-on-surface-variant';
      partNamePreview.textContent = window.sellerTranslate?.('سيتم نشر الإعلان بالاسم المكتوب أعلاه.')
        || 'سيتم نشر الإعلان بالاسم المكتوب أعلاه.';
      return;
    }

    if (cleanDefaultTitle) {
      const prefix = window.sellerTranslate?.('الاسم التلقائي للإعلان:') || 'الاسم التلقائي للإعلان:';
      partNamePreview.className = 'mt-1.5 text-xs font-semibold text-emerald-800';
      partNamePreview.textContent = `${prefix} ${cleanDefaultTitle}`;
    } else if (fullAutoName) {
      const prefix = window.sellerTranslate?.('الاسم التلقائي للإعلان:') || 'الاسم التلقائي للإعلان:';
      partNamePreview.className = 'mt-1.5 text-xs font-semibold text-emerald-800';
      partNamePreview.textContent = `${prefix} ${fullAutoName}`;
    } else {
      partNamePreview.className = 'mt-1.5 text-xs text-on-surface-variant';
      partNamePreview.textContent = window.sellerTranslate?.('سيتم إنشاء اسم الإعلان تلقائياً من نوع القطعة والجهة المختارة، ويمكنك تعديله بحرية.')
        || 'سيتم إنشاء اسم الإعلان تلقائياً من نوع القطعة والجهة المختارة، ويمكنك تعديله بحرية.';
    }
  }

  // Populate Multi-Select Year Dropdown Options (descending from 2027 down to 1980)
  const selectedCreateYears = new Set();
  let hoveredCreateYear = null;
  let createYearOpenedAt = 0;
  const maxCreateYear = Math.max(new Date().getFullYear(), VEHICLE_YEAR_MAX);
  for (let yr = maxCreateYear; yr >= VEHICLE_YEAR_MIN; yr--) {
    const yearStr = String(yr);
    const label = document.createElement('label');
    label.className = 'create-year-option flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-transparent hover:bg-surface-container cursor-pointer select-none transition text-xs font-mono font-bold text-on-surface';
    label.dataset.year = yearStr;
    label.innerHTML = `
      <input type="checkbox" value="${yearStr}" class="create-year-checkbox w-3.5 h-3.5 rounded text-primary border-outline-variant focus:ring-primary cursor-pointer shrink-0">
      <span>${yearStr}</span>
    `;
    createYearOptions.appendChild(label);
  }

  function getFormattedCreateYears() {
    return formatCompactYearField(Array.from(selectedCreateYears));
  }

  function updateCreateYearHoverPreview() {
    const singleSelected = selectedCreateYears.size === 1 ? Number(Array.from(selectedCreateYears)[0]) : null;
    const hoverNum = Number(hoveredCreateYear);
    const showPreview = singleSelected !== null && Number.isFinite(hoverNum) && hoverNum !== singleSelected;
    const minPreview = showPreview ? Math.min(singleSelected, hoverNum) : null;
    const maxPreview = showPreview ? Math.max(singleSelected, hoverNum) : null;

    createYearOptions.querySelectorAll('.create-year-option').forEach(label => {
      const yrNum = Number(label.dataset.year);
      const checked = selectedCreateYears.has(label.dataset.year);
      const inPreview = showPreview && !checked && yrNum >= minPreview && yrNum <= maxPreview;
      label.classList.toggle('bg-primary/5', inPreview);
      label.classList.toggle('border-primary/20', inPreview);
    });
  }

  function syncCreateYearUI() {
    const formatted = getFormattedCreateYears();
    const hasSelection = selectedCreateYears.size > 0;
    createYearPlaceholder.classList.toggle('hidden', hasSelection);
    createYearValueEl.classList.toggle('hidden', !hasSelection);
    createYearValueEl.textContent = formatted;
    createYearClearBtn.classList.toggle('hidden', !hasSelection);

    createYearOptions.querySelectorAll('.create-year-option').forEach(label => {
      const yr = label.dataset.year;
      const checked = selectedCreateYears.has(yr);
      const cb = label.querySelector('.create-year-checkbox');
      if (cb) cb.checked = checked;
      label.classList.toggle('bg-primary/10', checked);
      label.classList.toggle('border-primary/30', checked);
    });
    updateCreateYearHoverPreview();
    updatePartNamePreview();
  }

  Object.defineProperty(yearSelect, 'value', {
    get() {
      return getFormattedCreateYears();
    },
    set(val) {
      selectedCreateYears.clear();
      const raw = String(val ?? '').trim();
      if (raw) {
        const parsed = parseYearField(raw);
        if (parsed.isValid) {
          parsed.years.forEach(y => selectedCreateYears.add(String(y)));
        }
      }
      syncCreateYearUI();
    }
  });

  function openCreateYearDropdown() {
    createYearOpenedAt = Date.now();
    createYearMenu.classList.remove('hidden');
    yearSelect.setAttribute('aria-expanded', 'true');
  }

  function closeCreateYearDropdown(advanceToNext = false) {
    if (createYearMenu.classList.contains('hidden')) return;
    createYearMenu.classList.add('hidden');
    yearSelect.setAttribute('aria-expanded', 'false');
    if (advanceToNext && selectedCreateYears.size > 0) {
      yearSelect.dispatchEvent(new Event('change'));
    }
  }

  yearSelect.showPicker = openCreateYearDropdown;

  yearSelect.addEventListener('click', () => {
    if (Date.now() - createYearOpenedAt < 80) return;
    if (createYearMenu.classList.contains('hidden')) {
      openCreateYearDropdown();
    } else {
      closeCreateYearDropdown(true);
    }
  });

  createYearOptions.addEventListener('change', (e) => {
    const cb = e.target.closest('.create-year-checkbox');
    if (!cb) return;
    if (cb.checked) {
      if (selectedCreateYears.size > 0) {
        const existingNums = Array.from(selectedCreateYears).map(Number).filter(Number.isFinite);
        const clickedNum = Number(cb.value);
        const startYear = Math.min(...existingNums, clickedNum);
        const endYear = Math.max(...existingNums, clickedNum);
        for (let yr = startYear; yr <= endYear; yr++) {
          selectedCreateYears.add(String(yr));
        }
      } else {
        selectedCreateYears.add(cb.value);
      }
    } else {
      selectedCreateYears.delete(cb.value);
    }
    syncCreateYearUI();
  });

  createYearOptions.addEventListener('mouseover', (e) => {
    const option = e.target.closest('.create-year-option');
    const yr = option ? option.dataset.year : null;
    if (hoveredCreateYear !== yr) {
      hoveredCreateYear = yr;
      updateCreateYearHoverPreview();
    }
  });

  createYearOptions.addEventListener('mouseleave', () => {
    if (hoveredCreateYear !== null) {
      hoveredCreateYear = null;
      updateCreateYearHoverPreview();
    }
  });

  createYearClearBtn.addEventListener('click', () => {
    selectedCreateYears.clear();
    syncCreateYearUI();
  });

  createYearDoneBtn.addEventListener('click', () => {
    closeCreateYearDropdown(true);
  });

  createYearContainer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !createYearMenu.classList.contains('hidden')) {
      e.stopPropagation();
      closeCreateYearDropdown(false);
    } else if (e.key === 'Enter' && !createYearMenu.classList.contains('hidden')) {
      e.preventDefault();
      closeCreateYearDropdown(true);
    }
  });

  document.addEventListener('click', (e) => {
    if (createYearMenu.classList.contains('hidden')) return;
    if (Date.now() - createYearOpenedAt < 80) return;
    if (createYearContainer.contains(e.target)) return;
    const clickedOtherField = vehiclePair.make.root.contains(e.target) || vehiclePair.model.root.contains(e.target) || categorySelect.contains(e.target) || subcategorySelect.contains(e.target);
    closeCreateYearDropdown(!clickedOtherField);
  });

  function syncCreateEngineCCHint({ autoDefault = false } = {}) {
    const cat = String(categorySelect?.value || '').trim();
    const sub = String(subcategorySelect?.value || '').trim();
    const isSensitive = sub ? isPartEngineCCSensitive(sub, cat) : isEngineCCRecommendedCategory(cat);
    const shouldDefaultAll = sub ? !isSensitive : isEngineCCDefaultAllCategory(cat);
    if (autoDefault && !engineCCManuallySelected && shouldDefaultAll && engineCCSelect) {
      engineCCSelect.value = 'all';
    }
    const currentCC = normalizeEngineCC(engineCCSelect?.value) || 'all';
    const shouldRecommend = isSensitive && currentCC === 'all';
    if (engineCCHintEl) {
      engineCCHintEl.classList.toggle('hidden', !shouldRecommend);
    }
    if (engineCCHintTextEl && shouldRecommend) {
      engineCCHintTextEl.textContent = isCreationEn()
        ? 'Required for accurate fitment: this part varies by Engine CC — please select the engine displacement.'
        : 'مهم للتطابق: هذه القطعة تختلف حسب سعة المحرك (CC) — يرجى تحديد سعة المحرك بدقة.';
    }
  }

  function refreshCreateEngineCCOptions({ preserveValue = true } = {}) {
    if (!engineCCSelect) return;
    const prevVal = preserveValue ? (normalizeEngineCC(engineCCSelect.value) || 'all') : 'all';
    populateEngineCCSelect(engineCCSelect, {
      make: makeSelect.value,
      model: modelSelect.value,
      lang: isCreationEn() ? 'en' : 'ar',
      includeAllOption: true,
      allOptionValue: 'all',
      includeShowAllEscapeHatch: true,
      forceShowAll: engineCCForceShowAll,
      currentValue: prevVal
    });
    syncCreateEngineCCHint({ autoDefault: false });
  }

  engineCCSelect?.addEventListener('change', () => {
    if (engineCCSelect.value === ENGINE_CC_SHOW_ALL_SENTINEL) {
      engineCCForceShowAll = true;
      refreshCreateEngineCCOptions({ preserveValue: false });
      openSelectDropdown(engineCCSelect);
      return;
    }
    engineCCManuallySelected = true;
    syncCreateEngineCCHint({ autoDefault: false });
  });

  makeSelect.addEventListener('change', () => {
    closeCreateYearDropdown(false);
    engineCCForceShowAll = false;
    refreshCreateEngineCCOptions({ preserveValue: true });
    updatePartNamePreview();
    if (makeSelect.value && !modelSelect.value) {
      openSelectDropdown(modelSelect);
    }
  });

  modelSelect.addEventListener('change', () => {
    engineCCForceShowAll = false;
    refreshCreateEngineCCOptions({ preserveValue: true });
    updatePartNamePreview();
    if (modelSelect.value) {
      openSelectDropdown(yearSelect);
    }
  });

  yearSelect.addEventListener('change', () => {
    updatePartNamePreview();
    if (yearSelect.value.trim()) {
      openSelectDropdown(categorySelect);
    }
  });

  // Category -> Subcategories hierarchy
  const isCreationEn = () => String(document.documentElement.lang || 'ar').toLowerCase().startsWith('en');
  refreshCreateEngineCCOptions({ preserveValue: false });

  function populateCategories() {
    const en = isCreationEn();
    const prev = categorySelect.value;
    const firstOpt = categorySelect.options[0];
    categorySelect.replaceChildren(firstOpt);
    getCategories({ includeOther: true }).forEach(cat => {
      const rec = getCategoryRecord(cat);
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = en ? (rec?.name_en || cat) : (rec?.name_ar || cat);
      opt.setAttribute('data-preserve-language', '');
      categorySelect.appendChild(opt);
    });
    if (prev) categorySelect.value = prev;
  }
  populateCategories();

  function populateSubcategories(cat) {
    const en = isCreationEn();
    const prev = subcategorySelect.value;
    const subs = getSubcategories(cat, { includeOther: true });
    subcategorySelect.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.disabled = true;
    const autoSelectOther = isOtherTaxonomyValue(cat) && subs.includes(OTHER_PART_NAME);
    placeholder.selected = !autoSelectOther && (!prev || !subs.includes(prev));
    placeholder.textContent = subs.length
      ? (en ? 'Select part type' : 'اختر نوع القطعة')
      : (en ? 'Select main category first' : 'اختر التصنيف أولاً');
    subcategorySelect.appendChild(placeholder);
    subs.forEach(sub => {
      const rec = getPartRecord(sub, cat);
      const opt = document.createElement('option');
      opt.value = sub;
      opt.textContent = en ? (rec?.name_en || sub) : (rec?.name_ar || sub);
      opt.setAttribute('data-preserve-language', '');
      subcategorySelect.appendChild(opt);
    });
    if (autoSelectOther) {
      subcategorySelect.value = OTHER_PART_NAME;
    } else if (prev && subs.includes(prev)) {
      subcategorySelect.value = prev;
    }
    syncCustomPartNameUI();
  }

  // Part Type (Used Imported vs New), 3-level condition grade, & Manufacturer Country
  const partTypeUsedRadio = document.getElementById('create-part-type-used');
  const partTypeNewRadio = document.getElementById('create-part-type-new');
  const partTypeUsedCard = document.getElementById('create-part-type-used-card');
  const partTypeNewCard = document.getElementById('create-part-type-new-card');
  const conditionGradeWrap = document.getElementById('create-condition-grade-wrap');
  const manufacturerCountryWrap = document.getElementById('create-manufacturer-country-wrap');
  const manufacturerCountrySelect = document.getElementById('create-manufacturer-country');
  const manufacturerCountryCustom = document.getElementById('create-manufacturer-country-custom');
  const sourceInputEl = document.getElementById('create-source');

  function populateManufacturerCountries() {
    if (!manufacturerCountrySelect) return;
    const en = isCreationEn();
    const prev = manufacturerCountrySelect.value;
    const firstOpt = manufacturerCountrySelect.options[0];
    manufacturerCountrySelect.replaceChildren(firstOpt);
    MANUFACTURER_COUNTRIES.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.value;
      opt.textContent = en ? c.en : `${c.ar} (${c.en})`;
      opt.setAttribute('data-preserve-language', '');
      manufacturerCountrySelect.appendChild(opt);
    });
    const otherOpt = document.createElement('option');
    otherOpt.value = '__other__';
    otherOpt.textContent = en ? 'Other country (enter manually)...' : 'دولة أخرى (اكتبها يدوياً)...';
    otherOpt.setAttribute('data-preserve-language', '');
    manufacturerCountrySelect.appendChild(otherOpt);
    if (prev) manufacturerCountrySelect.value = prev;
  }
  populateManufacturerCountries();

  window.addEventListener('seller-language-changed', () => {
    populateCategories();
    populateSubcategories(categorySelect.value);
    syncPositionSelectorUI();
    populateManufacturerCountries();
    refreshCreateEngineCCOptions({ preserveValue: true });
  });

  function getSelectedPartType() {
    return partTypeNewRadio?.checked ? PART_TYPES.NEW : PART_TYPES.USED;
  }

  function getSelectedConditionGrade() {
    const checked = document.querySelector('input[name="create-condition-grade"]:checked');
    return checked ? checked.value : 'good';
  }

  function getSelectedManufacturerCountry() {
    const val = String(manufacturerCountrySelect?.value || '').trim();
    if (val === '__other__') {
      return String(manufacturerCountryCustom?.value || '').trim();
    }
    return val;
  }

  function syncPartTypeAndGradeUI() {
    const isNew = getSelectedPartType() === PART_TYPES.NEW;
    if (partTypeUsedCard) {
      partTypeUsedCard.className = isNew
        ? 'flex items-start gap-3 p-3.5 rounded-xl border border-outline-variant bg-surface-container-lowest hover:border-outline cursor-pointer transition-colors'
        : 'flex items-start gap-3 p-3.5 rounded-xl border-2 border-primary bg-primary/5 cursor-pointer transition-colors';
    }
    if (partTypeNewCard) {
      partTypeNewCard.className = isNew
        ? 'flex items-start gap-3 p-3.5 rounded-xl border-2 border-blue-600 bg-blue-50/50 cursor-pointer transition-colors'
        : 'flex items-start gap-3 p-3.5 rounded-xl border border-outline-variant bg-surface-container-lowest hover:border-outline cursor-pointer transition-colors';
    }
    conditionGradeWrap?.classList.toggle('hidden', isNew);
    manufacturerCountryWrap?.classList.toggle('hidden', !isNew);
    if (manufacturerCountrySelect) manufacturerCountrySelect.required = isNew;
    const isCustomCountry = isNew && manufacturerCountrySelect?.value === '__other__';
    manufacturerCountryCustom?.classList.toggle('hidden', !isCustomCountry);
    if (manufacturerCountryCustom) manufacturerCountryCustom.required = isCustomCountry;
    if (sourceInputEl) {
      sourceInputEl.placeholder = isNew
        ? 'مثال: أصلي بالعلبة / بديل عالي الجودة'
        : 'مثال: وارد اليابان / أوروبا - خلع فابريكا';
    }

    const activeGrade = getSelectedConditionGrade();
    const gradeStyles = {
      perfect: 'flex items-start gap-2.5 p-3 rounded-xl border-2 border-emerald-600 bg-emerald-50/60 cursor-pointer transition-colors',
      good: 'flex items-start gap-2.5 p-3 rounded-xl border-2 border-sky-600 bg-sky-50/50 cursor-pointer transition-colors',
      fair: 'flex items-start gap-2.5 p-3 rounded-xl border-2 border-amber-500 bg-amber-50/60 cursor-pointer transition-colors'
    };
    document.querySelectorAll('[data-grade-card]').forEach(card => {
      const grade = card.getAttribute('data-grade-card');
      card.className = grade === activeGrade
        ? gradeStyles[grade]
        : 'flex items-start gap-2.5 p-3 rounded-xl border border-outline-variant bg-surface-container-lowest hover:border-outline cursor-pointer transition-colors';
    });
  }

  partTypeUsedRadio?.addEventListener('change', syncPartTypeAndGradeUI);
  partTypeNewRadio?.addEventListener('change', syncPartTypeAndGradeUI);
  manufacturerCountrySelect?.addEventListener('change', () => {
    syncPartTypeAndGradeUI();
    if (manufacturerCountrySelect.value === '__other__') {
      manufacturerCountryCustom?.focus();
    }
  });
  document.querySelectorAll('input[name="create-condition-grade"]').forEach(el => {
    el.addEventListener('change', syncPartTypeAndGradeUI);
  });
  syncPartTypeAndGradeUI();

  const warrantyDaysInput = document.getElementById('create-warranty-days');
  const warrantySourceHint = document.getElementById('create-warranty-source-hint');
  let sellerWarrantyPolicy = normalizeSellerWarrantyPolicy({});
  let warrantyManuallyEdited = false;

  function applyPolicyWarrantyToInput({ force = false } = {}) {
    if (!warrantyDaysInput) return;
    if (warrantyManuallyEdited && !force) return;
    const cat = String(categorySelect.value || '').trim();
    const resolvedDays = resolveSellerWarrantyDaysForCategory(sellerWarrantyPolicy, cat);
    warrantyDaysInput.value = String(resolvedDays);
    if (warrantySourceHint) {
      const hasCatOverride = cat && Object.prototype.hasOwnProperty.call(sellerWarrantyPolicy.categoryWarrantyDays || {}, cat);
      warrantySourceHint.textContent = hasCatOverride
        ? `تم تطبيق ضمان تصنيف "${cat}" من إعدادات متجرك: ${formatWarrantyLabel(resolvedDays, 'ar')} (يمكنك تعديله لهذه القطعة).`
        : `الضمان الافتراضي لمتجرك: ${formatWarrantyLabel(resolvedDays, 'ar')} (يمكنك تعديله لهذه القطعة).`;
    }
  }

  warrantyDaysInput?.addEventListener('input', () => {
    warrantyManuallyEdited = true;
    const check = validateWarrantyDays(warrantyDaysInput.value);
    if (warrantySourceHint) {
      warrantySourceHint.textContent = check.ok
        ? `مدة الضمان لهذه القطعة: ${formatWarrantyLabel(check.days, 'ar')}`
        : check.error;
    }
  });

  document.getElementById('create-warranty-presets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-create-warranty-preset]');
    if (!btn || !warrantyDaysInput) return;
    const days = Number(btn.getAttribute('data-create-warranty-preset'));
    if (Number.isInteger(days) && days >= 1) {
      warrantyManuallyEdited = true;
      warrantyDaysInput.value = String(days);
      if (warrantySourceHint) {
        warrantySourceHint.textContent = `مدة الضمان لهذه القطعة: ${formatWarrantyLabel(days, 'ar')}`;
      }
    }
  });

  categorySelect.addEventListener('change', () => {
    populateSubcategories(categorySelect.value);
    selectedPosition = '';
    syncCustomPartNameUI();
    syncPositionSelectorUI();
    applyPolicyWarrantyToInput();
    syncCreateEngineCCHint({ autoDefault: true });
    updatePartNamePreview({ autoPopulate: true });
    if (isOtherTaxonomyValue(categorySelect.value)) {
      customPartNameInput?.focus();
    } else if (categorySelect.value) {
      openSelectDropdown(subcategorySelect);
    }
  });

  subcategorySelect.addEventListener('change', () => {
    selectedPosition = '';
    syncCustomPartNameUI();
    syncPositionSelectorUI();
    syncCreateEngineCCHint({ autoDefault: true });
    updatePartNamePreview({ autoPopulate: true });
    if (isOtherPartSelected()) {
      customPartNameInput?.focus();
    }
  });

  customPartNameInput?.addEventListener('input', () => {
    updatePartNamePreview({ autoPopulate: true });
  });

  partNameInput?.addEventListener('input', () => {
    const val = partNameInput.value.trim();
    partNameManuallyEdited = val.length > 0 && val !== computeCleanDefaultTitle();
    updatePartNamePreview({ autoPopulate: false });
  });

  // Pre-fill from Visual Part Finder Seller Shortcut (?categoryId=&partId=&position=&make=&model=&year=&engine_cc=)
  (function applyVisualFinderPrefill() {
    const params = new URLSearchParams(window.location.search);
    const rawMake = (params.get('make') || '').trim();
    const rawModel = (params.get('model') || '').trim();
    const rawYear = (params.get('year') || '').trim();
    const rawEngineCC = normalizeEngineCC(params.get('engine_cc') || params.get('engineCC') || '') || '';
    const rawCat = (params.get('category') || params.get('categoryId') || '').trim();
    const rawPart = (params.get('part') || params.get('partId') || '').trim();
    const rawPos = (params.get('position') || '').trim();

    if (rawMake || rawModel) {
      vehiclePair.setValues({ make: rawMake, model: rawModel }, { silent: true });
    }
    if (rawYear) {
      yearSelect.value = rawYear;
    }
    refreshCreateEngineCCOptions({ preserveValue: false });
    if (rawEngineCC && engineCCSelect) {
      engineCCSelect.value = rawEngineCC;
      if (engineCCSelect.value !== rawEngineCC) {
        engineCCForceShowAll = true;
        refreshCreateEngineCCOptions({ preserveValue: false });
        engineCCSelect.value = rawEngineCC;
      }
      engineCCManuallySelected = true;
    }
    if (rawCat || rawPart) {
      const resolved = resolveLegacyCategoryAndPart(rawCat, rawPart, rawPos);
      if (resolved.category) {
        categorySelect.value = resolved.category;
        populateSubcategories(resolved.category);
      }
      if (resolved.subcategory) {
        subcategorySelect.value = resolved.subcategory;
      }
      if (resolved.position) {
        selectedPosition = resolved.position;
      }
      syncPositionSelectorUI();
    }
    syncCreateEngineCCHint({ autoDefault: !rawEngineCC });
    updatePartNamePreview({ autoPopulate: Boolean(rawPart) });
  })();

  let sellerTrackInventory = false;

  // Require authenticated non-anonymous seller session before revealing UI or greetings
  guardSellerPage({
    auth,
    onAuthStateChanged,
    buyerRedirect: '/buyer_account',
    guestRedirect: '/login',
    onAuthorized: async (seller) => {
      const nameEl = document.getElementById('creation-seller-name');
      const storeEl = document.getElementById('creation-store-line');
      let profile = null;
      try { profile = await getSellerProfile(seller.uid); } catch { /* optional */ }
      try {
        sellerWarrantyPolicy = await fetchSellerWarrantySettings();
        applyPolicyWarrantyToInput();
      } catch {
        applyPolicyWarrantyToInput();
      }
      sellerTrackInventory = Boolean(profile?.trackInventory);
      const quantityWrap = document.getElementById('create-quantity-wrap');
      const quantityInput = document.getElementById('create-quantity');
      if (quantityWrap) quantityWrap.classList.toggle('hidden', !sellerTrackInventory);
      if (quantityInput) quantityInput.required = sellerTrackInventory;
      const name = profile?.sellerName?.trim() || seller.displayName || localStorage.getItem('boop_merchant_name') || '';
      if (name && nameEl) nameEl.textContent = ` يا ${name}`;
      if (profile?.storeName?.trim() && storeEl) {
        storeEl.setAttribute('data-preserve-language', '');
        storeEl.textContent = `${profile.storeName.trim()} | إدارة المخزن وعمليات البيع اليومية`;
      }
    }
  });

  // Multi-photo upload with compression and preview gallery
  const photosInput = document.getElementById('create-photos-input');
  const cameraInput = document.getElementById('create-camera-input');
  const cameraBtn = document.getElementById('create-camera-btn');
  const galleryBtn = document.getElementById('create-gallery-btn');
  const photosDropzone = document.getElementById('create-photos-dropzone');
  const photosGallery = document.getElementById('create-photos-gallery');
  let uploadedPhotos = [];

  function renderGallery() {
    photosGallery.innerHTML = '';
    photosGallery.classList.toggle('hidden', uploadedPhotos.length === 0);
    uploadedPhotos.forEach((dataUrl, index) => {
      const safeSrc = sanitizeImageUrl(dataUrl);
      if (!safeSrc) return;
      const tile = document.createElement('div');
      tile.className = 'relative rounded-lg border border-outline-variant overflow-hidden group aspect-video bg-surface-container';
      tile.innerHTML = `
        <img src="${escapeHtml(safeSrc)}" class="w-full h-full object-cover" alt="صورة القطعة ${index + 1}">
        ${index === 0 ? '<span class="absolute bottom-1 right-1 px-1.5 py-0.5 bg-primary/80 text-on-primary text-label-sm font-label-sm rounded">الواجهة الرئيسية</span>' : ''}
        <button data-index="${index}" class="remove-photo-btn absolute top-1.5 left-1.5 w-9 h-9 bg-error text-on-error rounded-full flex items-center justify-center shadow opacity-90 hover:opacity-100 transition-opacity" aria-label="حذف الصورة" title="حذف" type="button">
          <span class="material-symbols-outlined text-base" data-icon="close">close</span>
        </button>
      `;
      photosGallery.appendChild(tile);
    });
    photosGallery.querySelectorAll('.remove-photo-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        uploadedPhotos.splice(Number(btn.getAttribute('data-index')), 1);
        renderGallery();
      });
    });
  }

  const photosFeedback = document.getElementById('create-photos-feedback');

  function showPhotoFeedback(message) {
    if (!photosFeedback) return;
    const translated = window.sellerTranslate?.(message) || message;
    photosFeedback.textContent = translated;
    photosFeedback.classList.toggle('hidden', !translated);
  }


  // AI photo prefill: analyse the first added photo once, fill only empty
  // fields in later steps, never overwrite seller-entered values.
  let photoAiAnalyzed = false;
  let conditionManuallySet = false;
  let partTypeManuallySet = false;
  document.querySelectorAll('input[name="create-condition-grade"]').forEach(el =>
    el.addEventListener('change', () => { conditionManuallySet = true; }));
  document.querySelectorAll('input[name="create-part-type"]').forEach(el =>
    el.addEventListener('change', () => { partTypeManuallySet = true; }));
  function setPhotoAiNote(message) {
    const note = document.getElementById('create-photo-ai-note');
    if (!note) return;
    note.textContent = window.sellerTranslate?.(message) || message;
    note.classList.toggle('hidden', !message);
  }
  async function analyzeFirstPhotoForPrefill(file) {
    if (photoAiAnalyzed || !file) return;
    photoAiAnalyzed = true;
    setPhotoAiNote('بنحلّل أول صورة بالذكاء الاصطناعي عشان نملّي بيانات القطعة...');
    try {
      const [image, token] = await Promise.all([photoAnalysisPayload(file), getAccessToken()]);
      if (!token) throw new Error('سجّل دخولك كتاجر عشان نفعّل تحليل الصورة.');
      const response = await fetch(apiUrl('/api/seller/analyze-photo'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ image })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'تعذر تحليل الصورة. كمّل بياناتك يدوياً.');
      const suggestion = result.suggestion || {};
      const checkedCondition = document.querySelector('input[name="create-condition-grade"]:checked')?.value || '';
      const checkedPartType = document.querySelector('input[name="create-part-type"]:checked')?.value || '';
      const { apply, review } = planPhotoPrefill({
        partName: partNameManuallyEdited ? partNameInput?.value : '',
        category: categorySelect?.value || '',
        subcategory: subcategorySelect?.value || '',
        position: selectedPosition || '',
        conditionGrade: conditionManuallySet ? checkedCondition : '',
        partType: partTypeManuallySet ? checkedPartType : '',
        make: makeSelect?.value || '',
        model: modelSelect?.value || ''
      }, suggestion);
      let filled = false;
      if (apply.make || apply.model) {
        vehiclePair.setValues({ make: apply.make || makeSelect?.value || '', model: apply.model || modelSelect?.value || '' }, { silent: true });
        filled = true;
      }
      if (apply.category && apply.subcategory) {
        categorySelect.value = apply.category;
        populateSubcategories(apply.category);
        subcategorySelect.value = apply.subcategory;
        selectedPosition = apply.position || '';
        syncCustomPartNameUI();
        syncPositionSelectorUI();
        applyPolicyWarrantyToInput();
        syncCreateEngineCCHint({ autoDefault: true });
        updatePartNamePreview({ autoPopulate: true });
        filled = true;
      } else if (apply.partName && partNameInput && !partNameManuallyEdited && !partNameInput.value.trim()) {
        partNameInput.value = apply.partName;
        filled = true;
      }
      if (apply.conditionGrade && !conditionManuallySet) {
        document.querySelectorAll('input[name="create-condition-grade"]').forEach(el => { el.checked = el.value === apply.conditionGrade; });
        filled = true;
      }
      if (apply.partType && !partTypeManuallySet) {
        document.querySelectorAll('input[name="create-part-type"]').forEach(el => { el.checked = el.value === apply.partType; });
        syncPartTypeAndGradeUI();
        filled = true;
      }
      if (review.length) {
        for (const el of [categorySelect, subcategorySelect]) el?.classList.add('ring-2', 'ring-amber-400');
      }
      setPhotoAiNote(filled
        ? 'اقتراح الذكاء الاصطناعي — راجع التصنيف وبيانات القطعة في الخطوات الجاية وعدّلها قبل النشر.'
        : 'مقدرناش نحدد القطعة من الصورة بثقة. كمّل بياناتها يدوياً في الخطوات الجاية.');
    } catch (err) {
      setPhotoAiNote(err?.message || 'تعذر تحليل الصورة. كمّل بياناتك يدوياً.');
    }
  }

  async function addPhotos(files) {
    showPhotoFeedback('');
    const remainingSlots = Math.max(0, MAX_PHOTOS_PER_LISTING - uploadedPhotos.length);
    const incoming = [...files];
    if (incoming.length > remainingSlots) {
      showPhotoFeedback(`يمكنك رفع حتى ${MAX_PHOTOS_PER_LISTING} صور كحد أقصى لكل قطعة.`);
    }
    const candidates = incoming.slice(0, remainingSlots);
    if (candidates.length && uploadedPhotos.length === 0) void analyzeFirstPhotoForPrefill(candidates[0]);
    const validFiles = [];
    for (const file of candidates) {
      try {
        validateImageFile(file);
        validFiles.push(file);
      } catch (err) {
        console.error('Could not validate photo:', err);
        showPhotoFeedback(err.message);
      }
    }

    // Compress and upload up to 3 photos concurrently so sellers aren't blocked waiting serially
    const CONCURRENCY = 3;
    for (let i = 0; i < validFiles.length; i += CONCURRENCY) {
      const batch = validFiles.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(batch.map(file => uploadListingPhoto(file)));
      for (const result of results) {
        if (result.status === 'fulfilled') {
          try {
            validateListingPhotos([...uploadedPhotos, result.value]);
            uploadedPhotos.push(result.value);
          } catch (err) {
            showPhotoFeedback(err.message);
          }
        } else {
          console.error('Could not process photo:', result.reason);
          showPhotoFeedback(result.reason?.message || 'تعذر رفع الصورة.');
        }
      }
      renderGallery();
    }
  }

  photosDropzone.addEventListener('click', () => photosInput.click());
  photosDropzone.addEventListener('dragover', e => {
    e.preventDefault();
    photosDropzone.classList.add('border-secondary');
  });
  photosDropzone.addEventListener('dragleave', () => photosDropzone.classList.remove('border-secondary'));
  photosDropzone.addEventListener('drop', e => {
    e.preventDefault();
    photosDropzone.classList.remove('border-secondary');
    if (e.dataTransfer.files.length) addPhotos([...e.dataTransfer.files]);
  });
  photosInput.addEventListener('change', () => {
    if (photosInput.files.length) addPhotos([...photosInput.files]);
    photosInput.value = '';
  });

  if (cameraBtn && cameraInput) {
    cameraBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (supportsLiveCamera()) {
        openCameraCaptureModal({
          onCapture: file => addPhotos([file]),
          onFallback: () => cameraInput.click(),
          onError: msg => showPhotoFeedback(msg)
        });
        return;
      }
      cameraInput.click();
    });
    cameraInput.addEventListener('change', () => {
      if (cameraInput.files.length) addPhotos([...cameraInput.files]);
      cameraInput.value = '';
    });
  }

  if (galleryBtn) {
    galleryBtn.addEventListener('click', e => {
      e.stopPropagation();
      photosInput.click();
    });
  }

  // Save the listing (always pending until reviewed) from either button
  const form = document.getElementById('create-product-form');
  const draftBtn = document.getElementById('create-save-draft');

  function showCreationToast(message, isError = false) {
    let toast = document.getElementById('creation-status-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'creation-status-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }
    toast.className = `fixed top-5 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md px-5 py-3 rounded-xl shadow-xl border text-sm font-bold text-center ${
      isError ? 'bg-red-900 text-white border-red-700' : 'bg-emerald-900 text-white border-emerald-700'
    }`;
    toast.textContent = window.sellerTranslate?.(message) || message;
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => toast.remove(), 4500);
  }

  async function saveListing(sourceButton) {
    if (!wizardValidateAll()) return;
    const submitBtn = form.querySelector('button[type=submit]');
    const originalDraft = draftBtn.innerHTML;
    const originalSubmit = submitBtn.innerHTML;
    submitBtn.disabled = true;
    draftBtn.disabled = true;
    sourceButton.innerHTML = `<span class="material-symbols-outlined animate-spin text-xl">progress_activity</span> جاري الحفظ...`;

    const make = makeSelect.value;
    const model = modelSelect.value;
    const yearInput = document.getElementById('create-year');
    const year = yearInput.value.trim();
    const category = categorySelect.value;
    const subcategory = subcategorySelect.value;
    const customPartName = String(customPartNameInput?.value || '').trim();
    const posType = getPartPositionType(subcategory, category);
    const position = posType === POSITION_TYPES.NONE ? null : (selectedPosition || null);
    const rawPartName = document.getElementById('create-part-name').value.trim();
    const defaultPartTitle = isOtherPartSelected()
      ? customPartName
      : formatPartWithPosition(subcategory, position, 'ar');
    const partName = rawPartName || customPartName || defaultPartTitle || resolvePartName('', {
      subcategory,
      category,
      position: position || '',
      make,
      model,
      year,
      lang: 'ar'
    });
    const source = document.getElementById('create-source').value.trim();
    const price = parseOptionalPrice(document.getElementById('create-price').value).price;
    const tradePriceRaw = document.getElementById('create-trade-price')?.value || '';
    const tradePrice = tradePriceRaw === '' ? null : Number(tradePriceRaw);
    const quantity = sellerTrackInventory ? Number(document.getElementById('create-quantity').value) : 1;
    const partType = getSelectedPartType();
    const conditionGrade = partType === PART_TYPES.USED ? getSelectedConditionGrade() : null;
    const manufacturerCountry = partType === PART_TYPES.NEW ? getSelectedManufacturerCountry() : '';
    const conditionCheck = validatePartCondition({
      partType,
      conditionGrade,
      manufacturerCountry,
      requireGradeForUsed: true
    });

    const warrantyCheck = validateWarrantyDays(document.getElementById('create-warranty-days').value);
    const warrantyDays = warrantyCheck.ok ? warrantyCheck.days : null;

    const restoreButtons = () => {
      submitBtn.disabled = false;
      draftBtn.disabled = false;
      draftBtn.innerHTML = originalDraft;
      submitBtn.innerHTML = originalSubmit;
    };

    if (isOtherPartSelected() && !customPartName) {
      showCreationToast('يرجى كتابة اسم القطعة المخصص.', true);
      customPartNameInput?.focus();
      restoreButtons();
      return;
    }

    if (posType !== POSITION_TYPES.NONE && !position) {
      if (positionErrorEl) positionErrorEl.classList.remove('hidden');
      showCreationToast('يرجى اختيار الجهة / الموضع لهذه القطعة قبل الحفظ.', true);
      positionWrap?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      restoreButtons();
      return;
    }

    if (!conditionCheck.ok) {
      showCreationToast(conditionCheck.error, true);
      if (partType === PART_TYPES.NEW) {
        if (manufacturerCountrySelect?.value === '__other__') {
          manufacturerCountryCustom?.focus();
        } else {
          manufacturerCountrySelect?.focus();
        }
      }
      restoreButtons();
      return;
    }

    if (!warrantyCheck.ok) {
      showCreationToast(warrantyCheck.error, true);
      document.getElementById('create-warranty-days')?.focus();
      restoreButtons();
      return;
    }

    if (!make) {
      showCreationToast('يرجى اختيار الماركة من القائمة.', true);
      vehiclePair.make.open();
      restoreButtons();
      return;
    }

    if (!model) {
      showCreationToast('يرجى اختيار الموديل من القائمة.', true);
      vehiclePair.model.open();
      restoreButtons();
      return;
    }

    if (sellerTrackInventory && (!Number.isInteger(quantity) || quantity < 1)) {
      showCreationToast('يرجى إدخال كمية صحيحة أكبر من صفر.', true);
      restoreButtons();
      return;
    }

    const yearParsed = parseYearField(year);
    if (!yearParsed.isValid) {
      showCreationToast(yearParsed.error, true);
      openSelectDropdown(yearInput);
      restoreButtons();
      return;
    }
    const yearGuardError = listingYearError({ make, model, year });
    if (yearGuardError) {
      showCreationToast(yearGuardError, true);
      openSelectDropdown(yearInput);
      restoreButtons();
      return;
    }

    if (tradePrice !== null && (!Number.isFinite(tradePrice) || tradePrice <= 0)) { showCreationToast('سعر الورشة لازم يكون رقم أكبر من صفر أو سيبه فاضي.', true); restoreButtons(); return; }
    if (!confirmMissingPrice([{ partName, price }], { lang: document.documentElement.lang === 'en' ? 'en' : 'ar' })) {
      document.getElementById('create-price')?.focus();
      restoreButtons();
      return;
    }

    const photoUrls = uploadedPhotos.length
      ? [...uploadedPhotos]
      : [];

    try {
      const seller = await ensureSellerAuth();
      let profile = null;
      try { profile = await getSellerProfile(seller.uid); } catch { /* optional */ }

      const trackInventory = Boolean(profile?.trackInventory ?? sellerTrackInventory);
      const localizedVehicleAr = formatVehicleDisplay({ make, model, year, lang: 'ar' });
      const engineCC = normalizeEngineCC(engineCCSelect?.value) || 'all';
      const ccFitmentSuffix = engineCC && engineCC !== 'all' ? ` (${formatEngineCCLabel(engineCC, 'ar')})` : '';
      const newListing = {
        partName,
        make: make.toLowerCase(),
        model: model.toLowerCase(),
        year,
        engineCC,
        price,
        tradePrice,
        quantity,
        trackInventory,
        warrantyDays,
        partType: conditionCheck.partType,
        conditionGrade: conditionCheck.conditionGrade,
        manufacturerCountry: conditionCheck.manufacturerCountry,
        condition: formatPartConditionForStorage(conditionCheck),
        photoUrls,
        fitmentEvidence: `متوافق مع ${localizedVehicleAr || `${make} ${model} (${year})`}${ccFitmentSuffix}`,
        deliveryTerms: DEFAULT_INSURED_DELIVERY_TERMS,
        returnTerms: formatWarrantyLabel(warrantyDays, 'ar'),
        sellerName: profile?.sellerName || seller.displayName || localStorage.getItem('boop_merchant_name') || 'تاجر قطع غيار',
        sellerContact: profile?.phone || localStorage.getItem('boop_merchant_phone') || '',
        sellerLocation: profile?.address || '',
        status: 'pending', // Always pending until reviewed and approved by admin
        isAvailable: true,
        position
      };
      if (category) newListing.category = category;
      if (subcategory) newListing.subcategory = subcategory;
      if (source) newListing.source = source;

      await createListing(newListing);
      try {
        localStorage.removeItem(WIZARD_DRAFT_KEY);
        const lastCar = serializeLastCar({ make, model, year, engineCC });
        if (lastCar) localStorage.setItem(WIZARD_LAST_CAR_KEY, lastCar);
      } catch { /* ignore */ }
      showCreationToast(
        profile?.isVerified
          ? 'تم حفظ القطعة ونشرها تلقائياً في المتجر (حساب تاجر موثق).'
          : 'تم حفظ القطعة بنجاح بحالة: قيد المراجعة. ستظهر للزبائن بعد اعتماد الإدارة.'
      );
      setTimeout(() => {
        window.location.href = '/seller_dashboard?view=products';
      }, 900);
    } catch (err) {
      if (err?.isBuyer) {
        window.location.replace('/buyer_account');
        return;
      }
      if (err?.code === 'auth/seller-required') {
        const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        window.location.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
        return;
      }
      console.error('Failed to create listing:', err);
      showCreationToast('حدث خطأ أثناء حفظ القطعة: ' + err.message, true);
      restoreButtons();
    }
  }

  // ---- Step-by-step creation wizard (photos first) ----
  const wizardErrorEl = document.getElementById('creation-wizard-error');
  const wizardBackBtn = document.getElementById('creation-wizard-back');
  const wizardNextBtn = document.getElementById('creation-wizard-next');
  let wizardStep = 1;
  let wizardMaxReached = 1;
  let wizardCloneMode = false;

  // Optional fields collapsed under "تفاصيل إضافية (اختياري)".
  const optionalFieldsEl = document.getElementById('create-optional-fields');
  if (optionalFieldsEl) {
    const sourceWrap = document.getElementById('create-source')?.parentElement;
    if (halfCutComponentsWrap) optionalFieldsEl.appendChild(halfCutComponentsWrap);
    if (sourceWrap) optionalFieldsEl.appendChild(sourceWrap);
  }

  function collectWizardValues() {
    return {
      make: makeSelect?.value || '',
      model: modelSelect?.value || '',
      year: yearSelect?.value || '',
      engineCC: engineCCSelect?.value || 'all',
      category: categorySelect?.value || '',
      subcategory: subcategorySelect?.value || '',
      customPartName: customPartNameInput?.value || '',
      isOtherPart: isOtherPartSelected(),
      position: selectedPosition || '',
      positionRequired: activePositionType !== POSITION_TYPES.NONE,
      partName: partNameInput?.value || '',
      partNameManuallyEdited,
      source: document.getElementById('create-source')?.value || '',
      partType: getSelectedPartType(),
      conditionGrade: getSelectedConditionGrade(),
      manufacturerCountry: getSelectedManufacturerCountry(),
      manufacturerCountryCustom: manufacturerCountryCustom?.value || '',
      countryRequired: getSelectedPartType() === PART_TYPES.NEW,
      price: document.getElementById('create-price')?.value || '',
      tradePrice: document.getElementById('create-trade-price')?.value || '',
      warrantyDays: document.getElementById('create-warranty-days')?.value || '',
      quantity: document.getElementById('create-quantity')?.value || '1',
      trackInventory: sellerTrackInventory,
      halfCutComponents: [...selectedHalfCutComponents],
      step: wizardStep,
    };
  }

  function applyWizardValues(v = {}) {
    if (v.make || v.model) vehiclePair.setValues({ make: v.make || '', model: v.model || '' }, { silent: true });
    if (v.year) yearSelect.value = v.year;
    refreshCreateEngineCCOptions({ preserveValue: false });
    if (v.engineCC && engineCCSelect) {
      engineCCSelect.value = v.engineCC;
      if (engineCCSelect.value !== v.engineCC) {
        engineCCForceShowAll = true;
        refreshCreateEngineCCOptions({ preserveValue: false });
        engineCCSelect.value = v.engineCC;
      }
      engineCCManuallySelected = v.engineCC !== 'all';
    }
    if (v.category) {
      categorySelect.value = v.category;
      populateSubcategories(v.category);
    }
    if (v.subcategory) subcategorySelect.value = v.subcategory;
    if (v.customPartName && customPartNameInput) customPartNameInput.value = v.customPartName;
    syncCustomPartNameUI();
    if (v.position) selectedPosition = v.position;
    if (Array.isArray(v.halfCutComponents)) selectedHalfCutComponents = [...v.halfCutComponents];
    syncPositionSelectorUI();
    if (v.partType === PART_TYPES.NEW && partTypeNewRadio) partTypeNewRadio.checked = true;
    else if (partTypeUsedRadio) partTypeUsedRadio.checked = true;
    if (v.conditionGrade) {
      document.querySelectorAll('input[name="create-condition-grade"]').forEach((el) => { el.checked = el.value === v.conditionGrade; });
    }
    if (v.manufacturerCountry && manufacturerCountrySelect) {
      manufacturerCountrySelect.value = v.manufacturerCountry;
      if (manufacturerCountrySelect.value !== v.manufacturerCountry) {
        manufacturerCountrySelect.value = '__other__';
        if (manufacturerCountryCustom) manufacturerCountryCustom.value = v.manufacturerCountry;
      }
    }
    if (v.manufacturerCountryCustom && manufacturerCountryCustom) manufacturerCountryCustom.value = v.manufacturerCountryCustom;
    syncPartTypeAndGradeUI();
    const setVal = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined && val !== '') el.value = val; };
    setVal('create-source', v.source);
    setVal('create-price', v.price);
    setVal('create-trade-price', v.tradePrice);
    setVal('create-quantity', v.quantity || '1');
    if (v.warrantyDays) {
      setVal('create-warranty-days', v.warrantyDays);
      warrantyManuallyEdited = true;
    }
    partNameManuallyEdited = Boolean(v.partNameManuallyEdited && v.partName);
    if (partNameInput) partNameInput.value = v.partName || '';
    updatePartNamePreview({ autoPopulate: !partNameManuallyEdited });
    syncCreateEngineCCHint({ autoDefault: !v.engineCC });
  }

  function showWizardStep(step, { focus = false } = {}) {
    wizardStep = clampStep(step);
    wizardMaxReached = Math.max(wizardMaxReached, wizardStep);
    form.querySelectorAll('[data-wizard-step]').forEach((el) => {
      el.classList.toggle('hidden', Number(el.getAttribute('data-wizard-step')) !== wizardStep);
    });
    const lastCarEl = document.getElementById('creation-last-car');
    if (lastCarEl && wizardStep !== 2) lastCarEl.classList.add('hidden');
    else if (lastCarEl && lastCarEl.dataset.available === '1') {
      lastCarEl.classList.remove('hidden');
      lastCarEl.classList.add('flex');
    }
    document.querySelectorAll('[data-wizard-jump]').forEach((btn) => {
      const n = Number(btn.getAttribute('data-wizard-jump'));
      const active = n === wizardStep;
      const reachable = canJumpToStep(n, wizardMaxReached);
      btn.disabled = !reachable;
      btn.setAttribute('aria-current', active ? 'step' : 'false');
      btn.className = `w-full min-h-[48px] rounded-xl border px-1 py-2 text-xs font-extrabold ${active
        ? 'border-primary bg-primary text-white cursor-pointer'
        : reachable
          ? 'border-secondary/50 bg-secondary/5 text-on-surface cursor-pointer'
          : 'border-outline-variant bg-surface-container-low text-on-surface-variant opacity-60 cursor-not-allowed'}`;
    });
    if (wizardBackBtn) wizardBackBtn.classList.toggle('invisible', wizardStep === 1);
    if (wizardNextBtn) wizardNextBtn.classList.toggle('hidden', wizardStep === 4);
    if (wizardErrorEl) wizardErrorEl.classList.add('hidden');
    if (focus) {
      form.querySelector(`[data-wizard-step="${wizardStep}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function wizardFail(result) {
    if (wizardErrorEl) {
      wizardErrorEl.textContent = isCreationEn() ? result.messageEn : result.messageAr;
      wizardErrorEl.classList.remove('hidden');
    }
    if (result.field === 'create-position-pills') {
      positionErrorEl?.classList.remove('hidden');
      positionPillsEl?.querySelector('button')?.focus();
    } else if (result.field === 'create-make') vehiclePair.make.open();
    else if (result.field === 'create-model') vehiclePair.model.open();
    else if (result.field === 'create-year') yearSelect?.focus();
    else document.getElementById(result.field)?.focus();
    return false;
  }

  function wizardValidateStep(step) {
    const result = validateWizardStep(step, collectWizardValues());
    return result.ok ? true : wizardFail(result);
  }

  function wizardValidateAll() {
    for (let step = 1; step <= 4; step += 1) {
      const result = validateWizardStep(step, collectWizardValues());
      if (!result.ok) {
        showWizardStep(step);
        return wizardFail(result);
      }
    }
    return true;
  }

  wizardNextBtn?.addEventListener('click', () => {
    if (wizardValidateStep(wizardStep)) showWizardStep(wizardStep + 1, { focus: true });
  });
  wizardBackBtn?.addEventListener('click', () => showWizardStep(wizardStep - 1, { focus: true }));
  document.querySelectorAll('[data-wizard-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = Number(btn.getAttribute('data-wizard-jump'));
      if (canJumpToStep(target, wizardMaxReached)) showWizardStep(target, { focus: true });
    });
  });

  // Draft autosave (no photo files) + last-car memory.
  let wizardDraftTimer = null;
  function autosaveWizardDraft() {
    clearTimeout(wizardDraftTimer);
    wizardDraftTimer = setTimeout(() => {
      try { localStorage.setItem(WIZARD_DRAFT_KEY, serializeDraft(collectWizardValues())); } catch { /* ignore */ }
    }, 400);
  }
  form.addEventListener('input', autosaveWizardDraft);
  form.addEventListener('change', autosaveWizardDraft);

  (function initWizardState() {
    const params = new URLSearchParams(window.location.search);
    const hasPrefillParams = ['make', 'model', 'category', 'categoryId', 'part', 'partId'].some((k) => params.get(k));
    let restored = null;
    if (params.get('clone') === '1') {
      try {
        restored = parseDraft(sessionStorage.getItem(WIZARD_CLONE_KEY));
        sessionStorage.removeItem(WIZARD_CLONE_KEY);
      } catch { restored = null; }
      if (restored) {
        wizardCloneMode = true;
        document.getElementById('creation-clone-note')?.classList.remove('hidden');
      }
    }
    if (!restored && !hasPrefillParams) {
      try { restored = parseDraft(localStorage.getItem(WIZARD_DRAFT_KEY)); } catch { restored = null; }
      if (restored && (restored.make || restored.category || restored.partName)) {
        const note = document.getElementById('creation-wizard-draft-note');
        if (note) {
          note.textContent = 'رجعنا المسودة اللي كنت شغال عليها — الصور مش بتتحفظ في المسودة، فلو كنت ضفت صور ضيفها تاني في خطوة الصور.';
          note.classList.remove('hidden');
        }
      } else {
        restored = null;
      }
    }
    if (restored) {
      applyWizardValues(restored);
      wizardMaxReached = clampStep(restored.step || 1);
      showWizardStep(1);
    } else {
      showWizardStep(1);
    }
    // Last car offer (step 2).
    let lastCar = null;
    try { lastCar = parseLastCar(localStorage.getItem(WIZARD_LAST_CAR_KEY)); } catch { lastCar = null; }
    const lastCarEl = document.getElementById('creation-last-car');
    if (lastCar && lastCarEl && !makeSelect?.value) {
      lastCarEl.dataset.available = '1';
      const label = document.getElementById('creation-last-car-label');
      if (label) label.textContent = formatVehicleDisplay({ make: lastCar.make, model: lastCar.model, year: lastCar.year, lang: 'ar' }) || `${lastCar.make} ${lastCar.model}`;
      document.getElementById('creation-last-car-btn')?.addEventListener('click', () => {
        applyWizardValues({ ...collectWizardValues(), ...lastCar });
        lastCarEl.dataset.available = '';
        lastCarEl.classList.add('hidden');
        autosaveWizardDraft();
      });
    }
  })();

  form.addEventListener('submit', e => {
    e.preventDefault();
    if (wizardStep < 4) {
      if (wizardValidateStep(wizardStep)) showWizardStep(wizardStep + 1, { focus: true });
      return;
    }
    saveListing(form.querySelector('button[type=submit]'));
  });
  draftBtn.addEventListener('click', () => saveListing(draftBtn));
