import { fetchAvailableVehicleOptions } from '/supabase-client.js';
import { normalizeSearchValue, LEGACY_CATEGORY_MAP, LEGACY_PART_MAP } from '/parts-search.js';
import {
  POSITION_TYPES,
  getCategories,
  getCategoryRecord,
  getPartPositionType,
  getPartRecord,
  getPositionOptions,
  getSubcategories,
  resolveLegacyCategoryAndPart
} from '/product-categories.js';
import { openSelectDropdown } from '/html-utils.js?v=3';
import { createVehicleComboboxPair, populateVehicleYearSelect } from '/src/lib/vehicle-combobox.js';
import { mountNestedVehicleSearch } from '/src/lib/nested-vehicle-search.js?v=20261204-searchbar1';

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

for (const form of forms) {
  const initial = Object.fromEntries(
    ['make', 'model', 'year', 'category', 'part', 'position'].map((key) => [key, params.get(key) || ''])
  );
  const mappedCategory = (LEGACY_CATEGORY_MAP && LEGACY_CATEGORY_MAP[initial.category]) || initial.category;
  const mappedPart = (LEGACY_PART_MAP && LEGACY_PART_MAP[initial.part]) || initial.part;
  const resolvedInit = resolveLegacyCategoryAndPart(mappedCategory, mappedPart, initial.position);
  const initialCategory = resolvedInit.category || mappedCategory;
  const initialPart = resolvedInit.subcategory || mappedPart;
  const initialPosition = resolvedInit.position || '';

  if (form.hasAttribute('data-nested-vehicle-search')) {
    mountNestedVehicleSearch(form, {
      initial: {
        make: initial.make,
        model: initial.model,
        year: initial.year,
        category: initialCategory,
        part: initialPart
      }
    });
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

  const categories = getCategories();

  function getLocalizedCategoryOptions() {
    const en = isEnglishUi();
    return categories.map((cat) => {
      const rec = getCategoryRecord(cat);
      return { value: cat, label: en ? (rec?.name_en || cat) : (rec?.name_ar || cat) };
    });
  }

  function getLocalizedPartOptions(catValue) {
    const en = isEnglishUi();
    return getSubcategories(catValue).map((sub) => {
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

  function updateParts(selected = '', selectedPosition = '') {
    const subs = getLocalizedPartOptions(category.value);
    setOptions(part, subs, selected);
    part.disabled = !subs.length && !selected;
    updatePositions(selectedPosition);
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
    return Boolean(
      String(make?.value || '').trim()
      && String(model?.value || '').trim()
      && String(year?.value || '').trim()
      && String(category?.value || '').trim()
      && String(part?.value || '').trim()
    );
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

    if (submitBtn) {
      const hasAnySelection = filledCount > 0;
      submitBtn.classList.toggle('ring-4', hasAnySelection);
      submitBtn.classList.toggle('ring-emerald-500/25', hasAnySelection);
      submitBtn.classList.toggle('shadow-lg', hasAnySelection);
    }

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

  form.addEventListener('submit', () => {
    if (autoSubmitTimer !== null) {
      clearTimeout(autoSubmitTimer);
      autoSubmitTimer = null;
    }
  });

  window.addEventListener('pageshow', () => {
    cancelPendingAutoSubmit();
    syncSearchActionUi();
  });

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
    syncSearchActionUi();
  });

  make?.addEventListener('change', () => {
    if (make.value && model && !model.value && !model.disabled) {
      openSelectDropdown(model);
    }
    triggerAutoSearchIfComplete();
  });
  model?.addEventListener('change', () => {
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
}
