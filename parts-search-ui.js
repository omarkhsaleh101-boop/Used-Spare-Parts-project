import { fetchAvailableVehicleOptions } from '/supabase-client.js';
import {
  normalizeSearchValue,
  LEGACY_CATEGORY_MAP,
  LEGACY_PART_MAP,
  loadLastVehicle,
  saveLastVehicle,
  clearLastVehicle,
  saveRecentSearch
} from '/parts-search.js';
import {
  POSITION_TYPES,
  getCategories,
  getCategoryRecord,
  getPartPositionType,
  getPartRecord,
  getPositionOptions,
  getSubcategories,
  isPartEngineCCSensitive,
  resolveLegacyCategoryAndPart
} from '/product-categories.js';
import { openSelectDropdown } from '/html-utils.js';
import { createVehicleComboboxPair, populateVehicleYearSelect } from '/src/lib/vehicle-combobox.js';
import { buildNestedSearchUrl, mountNestedVehicleSearch } from '/src/lib/nested-vehicle-search.js';
import {
  ENGINE_CC_SHOW_ALL_SENTINEL,
  normalizeEngineCC,
  populateEngineCCSelect
} from '/src/data/engineDisplacements.js';

const forms = document.querySelectorAll('[data-parts-search]');
const params = new URLSearchParams(location.search);
const sharedListingsPromise = forms.length > 0 ? fetchAvailableVehicleOptions() : null;

function setOptions(select, entries, selected) {
  if (!select) return;
  const first = select.options[0];
  select.replaceChildren(first);
  for (const { value, label } of entries) {
    const option = new Option(label, value);
    option.setAttribute('data-preserve-language', '');
    select.add(option);
  }
  const normSelected = normalizeSearchValue(selected);
  const match = [...select.options].find((option) => normalizeSearchValue(option.value) === normSelected);
  if (selected && !match) {
    const option = new Option(selected, selected);
    option.setAttribute('data-preserve-language', '');
    select.add(option);
  }
  select.value = match?.value || selected || '';
}

function isEnglishDoc() {
  return String(document.documentElement?.lang || 'ar').toLowerCase().startsWith('en');
}

function bindCascadingEngineCCSelect(selectEl, { getMake, getModel, initialValue = '', onValidChange = null } = {}) {
  if (!selectEl || selectEl.tagName !== 'SELECT') return null;
  let showAllOverride = false;
  let requiredMode = false;
  let lastValidValue = normalizeEngineCC(initialValue);
  if (lastValidValue === 'all') lastValidValue = '';

  const refresh = (overrideValue) => {
    const lang = isEnglishDoc() ? 'en' : 'ar';
    const nextVal = overrideValue !== undefined
      ? normalizeEngineCC(overrideValue)
      : lastValidValue;
    const effectiveVal = nextVal === 'all' ? '' : nextVal;
    const makeVal = String(getMake?.() || '').trim();
    const modelVal = String(getModel?.() || '').trim();
    populateEngineCCSelect(selectEl, {
      make: makeVal,
      model: modelVal,
      selectedValue: effectiveVal,
      lang,
      includeEmptyOption: true,
      emptyLabelAr: requiredMode ? 'اختر سعة المحرك (مطلوب)...' : 'جميع المحركات (اختياري)',
      emptyLabelEn: requiredMode ? 'Select Engine CC (Required)...' : 'All Engines (Optional)',
      includeAllOption: false,
      showAll: showAllOverride,
      includeShowAllEscapeHatch: !showAllOverride
    });
    lastValidValue = selectEl.value === ENGINE_CC_SHOW_ALL_SENTINEL ? '' : (selectEl.value || '');
  };

  refresh(lastValidValue);

  selectEl.addEventListener('change', () => {
    if (selectEl.value === ENGINE_CC_SHOW_ALL_SENTINEL) {
      showAllOverride = true;
      refresh(lastValidValue);
      return;
    }
    lastValidValue = selectEl.value || '';
    if (typeof onValidChange === 'function') onValidChange(lastValidValue);
  });

  window.addEventListener('seller-language-changed', () => {
    refresh(lastValidValue);
  });

  return {
    refresh,
    setRequired: (isReq) => {
      const next = Boolean(isReq);
      if (requiredMode !== next) {
        requiredMode = next;
        refresh(lastValidValue);
      }
    },
    isRequired: () => requiredMode,
    resetForVehicleChange: () => {
      showAllOverride = false;
      refresh(lastValidValue);
    },
    setValue: (val) => {
      const norm = normalizeEngineCC(val);
      lastValidValue = norm === 'all' ? '' : norm;
      refresh(lastValidValue);
    }
  };
}

for (const form of forms) {
  const initial = Object.fromEntries(
    ['make', 'model', 'year', 'engine_cc', 'category', 'part', 'position'].map((key) => [key, params.get(key) || ''])
  );
  const initialEngineCC = normalizeEngineCC(initial.engine_cc || params.get('engineCC') || params.get('cc') || '');
  const mappedCategory = (LEGACY_CATEGORY_MAP && LEGACY_CATEGORY_MAP[initial.category]) || initial.category;
  const mappedPart = (LEGACY_PART_MAP && LEGACY_PART_MAP[initial.part]) || initial.part;
  const resolvedInit = resolveLegacyCategoryAndPart(mappedCategory, mappedPart, initial.position);
  const initialCategory = resolvedInit.category || mappedCategory;
  const initialPart = resolvedInit.subcategory || mappedPart;
  const initialPosition = resolvedInit.position || '';

  if (form.hasAttribute('data-nested-vehicle-search')) {
    const vehicleRoot = form.querySelector('[data-nested-vehicle-root]');
    const partRoot = form.querySelector('[data-nested-part-root]');

    if (vehicleRoot && partRoot) {
      const hasUrlVehicle = Boolean(initial.make || initial.model || initial.year);
      const savedVehicle = !hasUrlVehicle ? loadLastVehicle() : null;
      const initVehicle = {
        make: initial.make || savedVehicle?.make || '',
        model: initial.model || (initial.make ? '' : savedVehicle?.model) || '',
        year: initial.year || (initial.make ? '' : savedVehicle?.year) || ''
      };
      const initPartState = {
        category: initialCategory,
        part: initialPart
      };

      let splitRedirectTimer = null;
      let vehicleCtrl = null;
      let partCtrl = null;
      let syncHomeQuickChipStates = null;

      const syncSplitPersistence = ({ updateUrl = true } = {}) => {
        const v = vehicleCtrl ? vehicleCtrl.getValues() : initVehicle;
        const p = partCtrl ? partCtrl.getValues() : initPartState;

        if (v.make) {
          saveLastVehicle({ make: v.make, model: v.model || '', year: v.year || '' });
        } else {
          clearLastVehicle();
        }

        if (updateUrl && typeof window !== 'undefined' && window.history?.replaceState) {
          try {
            const nextUrl = new URL(window.location.href);
            const entries = [
              ['make', v.make],
              ['model', v.model],
              ['year', v.year],
              ['category', p.category],
              ['part', p.part]
            ];
            for (const [k, val] of entries) {
              if (val) nextUrl.searchParams.set(k, val);
              else nextUrl.searchParams.delete(k);
            }
            if (nextUrl.href !== window.location.href) {
              window.history.replaceState({}, '', nextUrl.toString());
            }
          } catch {
            // Ignore URL update errors
          }
        }

        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent('home-vehicle-updated', { detail: { ...v } }));
        }
        syncHomeQuickChipStates?.();
      };

      const isSplitComplete = () => {
        const v = vehicleCtrl ? vehicleCtrl.getValues() : initVehicle;
        const p = partCtrl ? partCtrl.getValues() : initPartState;
        return Boolean(v.make && v.model && v.year && p.category && p.part);
      };

      const cancelSplitRedirect = () => {
        if (splitRedirectTimer !== null) {
          clearTimeout(splitRedirectTimer);
          splitRedirectTimer = null;
        }
        vehicleCtrl?.setRedirecting(false);
        partCtrl?.setRedirecting(false);
      };

      const triggerSplitAutoNavigate = (activeController) => {
        if (!isSplitComplete()) return false;
        const v = vehicleCtrl.getValues();
        const p = partCtrl.getValues();
        cancelSplitRedirect();
        saveLastVehicle({ make: v.make, model: v.model, year: v.year });
        saveRecentSearch({ make: v.make, model: v.model, year: v.year, category: p.category, part: p.part });
        (activeController || partCtrl || vehicleCtrl)?.setRedirecting(true);

        const targetUrl = buildNestedSearchUrl(
          { make: v.make, model: v.model, year: v.year, category: p.category, part: p.part },
          form.getAttribute('action') || '/listing_page'
        );
        splitRedirectTimer = setTimeout(() => {
          splitRedirectTimer = null;
          if (!isSplitComplete()) {
            cancelSplitRedirect();
            return;
          }
          window.location.assign(targetUrl);
        }, 60);
        return true;
      };

      vehicleCtrl = mountNestedVehicleSearch(form, {
        rootEl: vehicleRoot,
        steps: ['make', 'model', 'year'],
        autoNavigate: false,
        bindFormSubmit: false,
        triggerIcon: 'directions_car',
        panelAlign: 'start',
        idPrefix: 'home-vehicle-search',
        initial: initVehicle,
        copyOverrides: {
          ar: {
            floatingLabel: 'عربيتك',
            triggerPlaceholder: 'اختار عربيتك (الماركة › الموديل › السنة)'
          },
          en: {
            floatingLabel: 'Your car',
            triggerPlaceholder: 'Choose your car (Make › Model › Year)'
          }
        },
        onChange: (_sel, { fromHover } = {}) => {
          if (fromHover) return;
          cancelSplitRedirect();
          syncSplitPersistence({ updateUrl: true });
        },
        onComplete: () => {
          syncSplitPersistence({ updateUrl: true });
          triggerSplitAutoNavigate(vehicleCtrl);
        },
        onClear: () => {
          cancelSplitRedirect();
          syncSplitPersistence({ updateUrl: true });
        }
      });

      partCtrl = mountNestedVehicleSearch(form, {
        rootEl: partRoot,
        steps: ['category', 'part'],
        autoNavigate: false,
        conditionalEngineCC: false,
        bindFormSubmit: false,
        triggerIcon: 'car_repair',
        panelAlign: 'end',
        idPrefix: 'home-part-search',
        initial: initPartState,
        copyOverrides: {
          ar: {
            floatingLabel: 'القطعة اللي محتاجها',
            triggerPlaceholder: 'اختار القطعة (القسم › اسم القطعة)'
          },
          en: {
            floatingLabel: 'The part you need',
            triggerPlaceholder: 'Choose the part (Category › Part Name)'
          }
        },
        onChange: (_sel, { fromHover } = {}) => {
          if (fromHover) return;
          cancelSplitRedirect();
          syncSplitPersistence({ updateUrl: true });
        },
        onComplete: () => {
          syncSplitPersistence({ updateUrl: true });
          triggerSplitAutoNavigate(partCtrl);
        },
        onClear: () => {
          cancelSplitRedirect();
          syncSplitPersistence({ updateUrl: true });
        }
      });

      form.__splitNestedVehicleSearch = { vehicle: vehicleCtrl, part: partCtrl };
      form.__nestedVehicleSearch = vehicleCtrl;

      // Popular model/part quick chips (home landing): set the real selector
      // state, persist/sync like a dropdown pick, then open the next missing
      // step — or navigate immediately when the selection is complete.
      syncHomeQuickChipStates = () => {
        const v = vehicleCtrl.getValues();
        const p = partCtrl.getValues();
        form.querySelectorAll('[data-home-model-chip]').forEach((chip) => {
          const active = chip.dataset.make === v.make && chip.dataset.model === v.model;
          chip.setAttribute('aria-pressed', String(active));
        });
        form.querySelectorAll('[data-home-part-chip]').forEach((chip) => {
          const active = chip.dataset.category === p.category && chip.dataset.part === p.part;
          chip.setAttribute('aria-pressed', String(active));
        });
      };

      const openNextIncompleteSplitStep = () => {
        if (isSplitComplete()) {
          triggerSplitAutoNavigate(partCtrl);
          return;
        }
        const v = vehicleCtrl.getValues();
        if (!v.make || !v.model || !v.year) {
          vehicleCtrl.open();
        } else {
          partCtrl.open();
        }
      };

      form.querySelectorAll('[data-home-model-chip]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const make = chip.dataset.make || '';
          const model = chip.dataset.model || '';
          if (!make || !model) return;
          const current = vehicleCtrl.getValues();
          const keepYear = current.make === make && current.model === model ? current.year : '';
          cancelSplitRedirect();
          vehicleCtrl.setState({ make, model, year: keepYear });
          syncSplitPersistence({ updateUrl: true });
          openNextIncompleteSplitStep();
        });
      });

      form.querySelectorAll('[data-home-part-chip]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const category = chip.dataset.category || '';
          const part = chip.dataset.part || '';
          if (!category || !part) return;
          cancelSplitRedirect();
          partCtrl.setState({ category, part });
          syncSplitPersistence({ updateUrl: true });
          openNextIncompleteSplitStep();
        });
      });

      syncHomeQuickChipStates();

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (isSplitComplete()) {
          triggerSplitAutoNavigate(partCtrl);
          return;
        }
        const v = vehicleCtrl.getValues();
        if (!v.make || !v.model || !v.year) {
          vehicleCtrl.open();
        } else {
          partCtrl.open();
        }
      });

      window.addEventListener('pageshow', () => {
        cancelSplitRedirect();
      });

      // Sync explorer CTA & storage with hydrated saved vehicle (without updating URL unless already present)
      if (initVehicle.make) {
        syncSplitPersistence({ updateUrl: hasUrlVehicle });
      }
    } else {
      mountNestedVehicleSearch(form, {
        steps: ['make', 'model', 'year', 'category', 'part'],
        initial: {
          make: initial.make,
          model: initial.model,
          year: initial.year,
          category: initialCategory,
          part: initialPart,
          engine_cc: initialEngineCC === 'all' ? '' : initialEngineCC
        }
      });
    }
    if (sharedListingsPromise) {
      sharedListingsPromise.catch((error) => {
        console.warn('Could not preload available vehicle options:', error);
      });
    }
    continue;
  }

  const rawMake = form.elements.make;
  const rawModel = form.elements.model;
  const year = form.elements.year;
  const engineCCSelect = form.elements.engine_cc || null;
  const engineCCWrap = form.querySelector('[data-engine-cc-filter-wrap]') || null;
  const engineCCRequiredBadge = form.querySelector('[data-engine-cc-required-badge]') || null;
  const engineCCErrorEl = form.querySelector('[data-engine-cc-error]') || null;
  const category = form.elements.category;
  const part = form.elements.part;
  const position = form.elements.position || null;
  const positionWrap = form.querySelector('[data-position-filter-wrap]') || null;

  function isEnglishUi() {
    return String(document.documentElement?.lang || 'ar').toLowerCase().startsWith('en');
  }

  function setVehicleLoadingState(isLoading) {
    if (make) {
      make.classList.toggle('animate-pulse', isLoading);
    }
    if (rawMake) {
      rawMake.classList.toggle('animate-pulse', isLoading);
      if (!isLoading) rawMake.removeAttribute('data-loading-select');
    }
  }

  // Mount bilingual searchable Make & Model comboboxes + dynamic 2027-1980 Year selector immediately
  const vehiclePair = createVehicleComboboxPair({
    makeEl: rawMake,
    modelEl: rawModel,
    yearEl: year,
    allowAll: true,
    required: false,
    variant: 'default',
    initialMake: initial.make,
    initialModel: initial.model,
    initialYear: initial.year,
    autoAdvance: false
  });
  form.__vehicleComboboxPair = vehiclePair;

  const make = vehiclePair.make?.hiddenInput || form.elements.make;
  const model = vehiclePair.model?.hiddenInput || form.elements.model;
  setVehicleLoadingState(false);

  if (year) {
    populateVehicleYearSelect(year, { allowAll: true, selectedValue: initial.year });
  }

  let onEngineCCValidChange = null;
  const engineCCController = bindCascadingEngineCCSelect(engineCCSelect, {
    getMake: () => make?.value || '',
    getModel: () => model?.value || '',
    initialValue: initialEngineCC,
    onValidChange: (val) => {
      if (typeof onEngineCCValidChange === 'function') onEngineCCValidChange(val);
    }
  });
  if (engineCCController) {
    form.__syncEngineCC = (val) => engineCCController.setValue(val);
  }

  const categories = getCategories({ includeOther: true });

  function getLocalizedCategoryOptions() {
    const en = isEnglishUi();
    return categories.map((cat) => {
      const rec = getCategoryRecord(cat);
      return { value: cat, label: en ? (rec?.name_en || cat) : (rec?.name_ar || cat) };
    });
  }

  function getLocalizedPartOptions(catValue) {
    const en = isEnglishUi();
    return getSubcategories(catValue, { includeOther: true }).map((sub) => {
      const rec = getPartRecord(sub, catValue);
      return { value: sub, label: en ? (rec?.name_en || sub) : (rec?.name_ar || sub) };
    });
  }

  setOptions(category, getLocalizedCategoryOptions(), initialCategory);

  function updatePositions(selected = '') {
    if (!position) return;
    const partValue = part?.value || '';
    const catValue = category?.value || '';
    const posType = partValue ? getPartPositionType(partValue, catValue) : POSITION_TYPES.NONE;
    if (!posType || posType === POSITION_TYPES.NONE) {
      setOptions(position, [], '');
      position.value = '';
      position.disabled = true;
      positionWrap?.classList.add('hidden');
      return;
    }
    const en = isEnglishUi();
    const options = getPositionOptions(posType).map((opt) => ({
      value: opt.id,
      label: en ? opt.en : opt.ar
    }));
    setOptions(position, options, selected);
    position.disabled = false;
    positionWrap?.classList.remove('hidden');
  }

  function isEngineCCRequiredForSelection() {
    if (!engineCCSelect) return false;
    const partValue = String(part?.value || '').trim();
    if (!partValue) return false;
    return isPartEngineCCSensitive(partValue, String(category?.value || '').trim());
  }

  function hasSpecificEngineCCSelected() {
    if (!engineCCSelect) return false;
    const val = String(engineCCSelect.value || '').trim();
    return Boolean(val && val !== 'all' && val !== ENGINE_CC_SHOW_ALL_SENTINEL);
  }

  function syncEngineCCRequirement({ showError = false } = {}) {
    if (!engineCCSelect) return false;
    const needsCC = isEngineCCRequiredForSelection();
    const hasCC = hasSpecificEngineCCSelected();
    const en = isEnglishUi();

    engineCCController?.setRequired(needsCC);
    engineCCSelect.required = needsCC;
    engineCCSelect.setAttribute('aria-required', needsCC ? 'true' : 'false');

    if (engineCCRequiredBadge) {
      engineCCRequiredBadge.classList.toggle('hidden', !needsCC);
      engineCCRequiredBadge.textContent = en ? 'Required *' : 'مطلوب لهذه القطعة *';
    }
    if (engineCCErrorEl) {
      const shouldShowErr = Boolean(showError && needsCC && !hasCC);
      engineCCErrorEl.classList.toggle('hidden', !shouldShowErr);
      engineCCErrorEl.textContent = en
        ? 'Please select your Engine CC because this part depends on engine displacement.'
        : 'يرجى تحديد سعة المحرك (CC) لأن هذه القطعة تختلف حسب المحرك.';
    }
    engineCCSelect.classList.toggle('border-amber-500', needsCC && !hasCC);
    engineCCSelect.classList.toggle('ring-2', needsCC && !hasCC);
    engineCCSelect.classList.toggle('ring-amber-400/35', needsCC && !hasCC);
    engineCCWrap?.setAttribute('data-engine-cc-required', needsCC ? 'true' : 'false');
    return needsCC;
  }

  function updateParts(selected = '', selectedPosition = '') {
    const subs = getLocalizedPartOptions(category.value);
    setOptions(part, subs, selected);
    part.disabled = !subs.length && !selected;
    updatePositions(selectedPosition);
    syncEngineCCRequirement({ showError: false });
  }

  // Expose helper so external filter chip / popstate sync can keep part & position cascades accurate
  form.__syncCategoryPartPosition = ({ category: nextCat = '', part: nextPart = '', position: nextPos = '' } = {}) => {
    setOptions(category, getLocalizedCategoryOptions(), nextCat);
    updateParts(nextPart, nextPos);
  };

  updateParts(initialPart, initialPosition);

  const submitBtn = form.querySelector('[data-parts-search-submit], button[type="submit"]');
  const submitLabelEl = submitBtn?.querySelector('[data-parts-search-submit-label]') || null;
  const searchHintEl = form.closest('div')?.querySelector('[data-parts-search-hint]')
    || form.querySelector('[data-parts-search-hint]')
    || null;
  const autoSearchEnabled = form.getAttribute('data-auto-search') !== 'false';
  let autoSubmitTimer = null;
  let autoSubmitFired = false;
  let labelBeforeAutoSubmit = '';

  function getSelectedFieldsCount() {
    const values = [make?.value, model?.value, year?.value, category?.value, part?.value];
    return values.filter((v) => String(v || '').trim() !== '').length;
  }

  function areAllFiveFieldsFilled() {
    const fiveReady = Boolean(
      String(make?.value || '').trim()
      && String(model?.value || '').trim()
      && String(year?.value || '').trim()
      && String(category?.value || '').trim()
      && String(part?.value || '').trim()
    );
    if (!fiveReady) return false;
    if (isEngineCCRequiredForSelection() && !hasSpecificEngineCCSelected()) return false;
    return true;
  }

  function cancelPendingAutoSubmit() {
    if (autoSubmitTimer !== null) {
      clearTimeout(autoSubmitTimer);
      autoSubmitTimer = null;
    }
    autoSubmitFired = false;
    if (submitBtn) {
      submitBtn.removeAttribute('data-auto-submitting');
      submitBtn.removeAttribute('aria-busy');
    }
    if (submitLabelEl && labelBeforeAutoSubmit) {
      submitLabelEl.textContent = labelBeforeAutoSubmit;
      labelBeforeAutoSubmit = '';
    }
  }

  function syncSearchActionUi() {
    const filledCount = getSelectedFieldsCount();
    const en = isEnglishUi();

    if (searchHintEl) {
      if (filledCount === 0) {
        searchHintEl.textContent = en
          ? 'Search starts automatically when all 5 fields are filled, or click Search anytime'
          : 'يبدأ البحث تلقائياً عند إكمال الحقول أو بالضغط على زر البحث في أي وقت';
      } else if (filledCount < 5) {
        searchHintEl.textContent = en
          ? `${filledCount} of 5 selected · Click Search anytime or finish for instant search`
          : `تم تحديد ${filledCount} من 5 · اضغط بحث الآن أو أكمل باقي الحقول للبحث التلقائي`;
      } else if (autoSubmitFired) {
        searchHintEl.textContent = en
          ? 'All details selected · Opening matching parts...'
          : 'اكتملت المواصفات · جارٍ فتح القطع المطابقة تلقائياً...';
      } else {
        searchHintEl.textContent = en
          ? 'All 5 fields selected · Click Search now'
          : 'تم تحديد جميع المواصفات (5 من 5) · اضغط بحث الآن';
      }
    }
  }

  function triggerAutoSearchIfComplete() {
    if (!autoSearchEnabled || !areAllFiveFieldsFilled()) {
      cancelPendingAutoSubmit();
      syncSearchActionUi();
      return;
    }
    if (autoSubmitFired) return;
    autoSubmitFired = true;
    syncSearchActionUi();

    const en = isEnglishUi();
    if (submitBtn) {
      submitBtn.setAttribute('data-auto-submitting', 'true');
      submitBtn.setAttribute('aria-busy', 'true');
    }
    if (submitLabelEl) {
      if (!labelBeforeAutoSubmit) {
        labelBeforeAutoSubmit = submitLabelEl.textContent.trim();
      }
      submitLabelEl.textContent = en
        ? 'Searching available parts...'
        : 'جارٍ البحث عن القطع المتاحة...';
    }

    autoSubmitTimer = setTimeout(() => {
      autoSubmitTimer = null;
      if (!areAllFiveFieldsFilled()) {
        cancelPendingAutoSubmit();
        syncSearchActionUi();
        return;
      }
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        form.submit();
      }
    }, 220);
  }

  form.addEventListener('submit', (e) => {
    if (autoSubmitTimer !== null) {
      clearTimeout(autoSubmitTimer);
      autoSubmitTimer = null;
    }
    if (isEngineCCRequiredForSelection() && !hasSpecificEngineCCSelected()) {
      e.preventDefault();
      cancelPendingAutoSubmit();
      syncEngineCCRequirement({ showError: true });
      engineCCSelect?.focus?.();
      openSelectDropdown(engineCCSelect);
      return;
    }
  });

  window.addEventListener('pageshow', () => {
    cancelPendingAutoSubmit();
    syncSearchActionUi();
  });

  onEngineCCValidChange = () => {
    syncEngineCCRequirement({ showError: false });
    triggerAutoSearchIfComplete();
  };

  syncEngineCCRequirement({ showError: false });
  syncSearchActionUi();
  window.addEventListener('seller-language-changed', () => {
    labelBeforeAutoSubmit = '';
    const currentCat = category?.value || '';
    const currentPart = part?.value || '';
    const currentPos = position?.value || '';
    if (category) {
      setOptions(category, getLocalizedCategoryOptions(), currentCat);
    }
    if (part) {
      updateParts(currentPart, currentPos);
    } else if (position && !position.disabled) {
      updatePositions(currentPos);
    }
    syncEngineCCRequirement({ showError: false });
    syncSearchActionUi();
  });

  make?.addEventListener('change', () => {
    engineCCController?.resetForVehicleChange();
    syncEngineCCRequirement({ showError: false });
    if (make.value && model && !model.value && !model.disabled) {
      openSelectDropdown(model);
    }
    triggerAutoSearchIfComplete();
  });
  model?.addEventListener('change', () => {
    engineCCController?.resetForVehicleChange();
    syncEngineCCRequirement({ showError: false });
    if (model.value && year && !year.value && !year.disabled) {
      openSelectDropdown(year);
    }
    triggerAutoSearchIfComplete();
  });
  year?.addEventListener('change', () => {
    if (year.value && category && !category.value && !category.disabled) {
      openSelectDropdown(category);
    }
    triggerAutoSearchIfComplete();
  });
  category?.addEventListener('change', () => {
    updateParts('', '');
    if (category.value && part && !part.value && !part.disabled) {
      openSelectDropdown(part);
    }
    triggerAutoSearchIfComplete();
  });
  part?.addEventListener('change', () => {
    updatePositions('');
    const needsCC = syncEngineCCRequirement({ showError: false });
    if (needsCC && !hasSpecificEngineCCSelected()) {
      syncSearchActionUi();
      openSelectDropdown(engineCCSelect);
      return;
    }
    // If position filter became available on the listing sidebar, avoid auto-submitting before buyer can pick a side
    if (position && !position.disabled && positionWrap && !positionWrap.classList.contains('hidden')) {
      syncSearchActionUi();
      return;
    }
    triggerAutoSearchIfComplete();
  });
  position?.addEventListener('change', () => {
    triggerAutoSearchIfComplete();
  });

  const query = form.elements.q;
  if (query) {
    const headerSearch = document.getElementById('header-search-input');
    const mobileSearch = document.getElementById('mobile-search-input');
    query.value = params.get('q') || params.get('query') || '';
    headerSearch?.addEventListener('input', () => { query.value = headerSearch.value.trim(); });
    mobileSearch?.addEventListener('input', () => { query.value = mobileSearch.value.trim(); });
  }

  // Keep background cache warm without blocking the searchable vehicle comboboxes
  if (sharedListingsPromise) {
    sharedListingsPromise.catch((error) => {
      console.warn('Could not preload available vehicle options:', error);
    });
  }

  form.dispatchEvent(new CustomEvent('parts-search-hydrated'));
}
