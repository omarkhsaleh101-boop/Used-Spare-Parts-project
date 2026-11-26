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

  make?.addEventListener('change', () => {
    if (make.value && model && !model.disabled) {
      openSelectDropdown(model);
    }
  });
  model?.addEventListener('change', () => {
    if (model.value && year && !year.disabled) {
      openSelectDropdown(year);
    }
  });
  year?.addEventListener('change', () => {
    if (year.value && category && !category.value && !category.disabled) {
      openSelectDropdown(category);
    }
  });
  category?.addEventListener('change', () => {
    updateParts();
    if (category.value && part && !part.disabled) {
      openSelectDropdown(part);
    }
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
