import { fetchAvailableVehicleOptions } from '/supabase-client.js';
import { normalizeSearchValue, LEGACY_CATEGORY_MAP, LEGACY_PART_MAP } from '/parts-search.js';
import { getCategories, getSubcategories } from '/product-categories.js';
import { openSelectDropdown } from '/html-utils.js?v=3';
import { createVehicleComboboxPair, populateVehicleYearSelect } from '/src/lib/vehicle-combobox.js';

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
  const match = [...select.options].find(option => normalizeSearchValue(option.value) === normSelected);
  if (selected && !match) {
    const option = new Option(selected, selected);
    option.setAttribute('data-preserve-language', '');
    select.add(option);
  }
  select.value = match?.value || selected || '';
}

for (const form of forms) {
  const rawMake = form.elements.make;
  const rawModel = form.elements.model;
  const year = form.elements.year;
  const category = form.elements.category;
  const part = form.elements.part;

  const initial = Object.fromEntries(['make', 'model', 'year', 'category', 'part'].map(key => [key, params.get(key) || '']));
  const initialCategory = (LEGACY_CATEGORY_MAP && LEGACY_CATEGORY_MAP[initial.category]) || initial.category;
  const initialPart = (LEGACY_PART_MAP && LEGACY_PART_MAP[initial.part]) || initial.part;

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
  setOptions(category, categories.map(cat => ({ value: cat, label: cat })), initialCategory);

  function updateParts(selected = '') {
    const subs = getSubcategories(category.value);
    setOptions(part, subs.map(sub => ({ value: sub, label: sub })), selected);
    part.disabled = !subs.length && !selected;
  }

  updateParts(initialPart);

  const submitBtn = form.querySelector('[data-parts-search-submit], button[type="submit"]');
  const submitLabelEl = submitBtn?.querySelector('[data-parts-search-submit-label]') || null;
  const searchHintEl = form.closest('div')?.querySelector('[data-parts-search-hint]')
    || form.querySelector('[data-parts-search-hint]')
    || null;
  const autoSearchEnabled = form.getAttribute('data-auto-search') !== 'false';
  let autoSubmitTimer = null;
  let autoSubmitFired = false;
  let labelBeforeAutoSubmit = '';

  function isEnglishUi() {
    return String(document.documentElement?.lang || 'ar').toLowerCase().startsWith('en');
  }

  function getSelectedFieldsCount() {
    const values = [make?.value, model?.value, year?.value, category?.value, part?.value];
    return values.filter(v => String(v || '').trim() !== '').length;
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
    updateParts();
    if (category.value && part && !part.value && !part.disabled) {
      openSelectDropdown(part);
    }
    triggerAutoSearchIfComplete();
  });
  part?.addEventListener('change', () => {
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
    sharedListingsPromise.catch(error => {
      console.warn('Could not preload available vehicle options:', error);
    });
  }
}
